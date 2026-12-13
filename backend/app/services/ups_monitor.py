"""UpsMonitor: polls every enabled UPS once a minute, keeps the live state, writes the history.

Called by the HealthMonitor on every poll (it returns the cache between minutes). apcupsd UPSes are asked in
parallel over NIS (3 s timeout each, so a dead address never stalls the rest); ESP32 UPSes come from the gateway's
/health («ups»: the last MQTT report per device). Three polls without an answer (or COMMLOST) → not online.
"""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta

import structlog
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ups import Ups, UpsReading
from app.services.alarm_rules import UpsView
from app.services.boards import MQTT_STALE_S
from app.services.ups_catalog import MODELS, effective_watts
from app.services.ups_client import UpsStatus, UpsUnavailable, fetch_nis, from_mqtt

logger = structlog.get_logger()

POLL_EVERY_S = 60
MISSES_UNREACHABLE = 3

Fetch = Callable[[str, int], Awaitable[UpsStatus]]


@dataclass
class UpsLive:
    id: int
    name: str
    model: str
    powers: str
    source: str
    boiler_room: bool
    watts: int | None
    status: UpsStatus | None     # the last answer (kept while it is silent — then online is False)
    online: bool
    misses: int
    last_ok: datetime | None

    def to_dict(self) -> dict:
        d = asdict(self)
        d["last_ok"] = self.last_ok.isoformat() if self.last_ok else None
        if self.status is not None:
            d["status"]["flags"] = sorted(self.status.flags)
        return d


def _parse_ts(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        ts = datetime.fromisoformat(value)
    except ValueError:
        return None
    return ts if ts.tzinfo else ts.replace(tzinfo=UTC)


class UpsMonitor:
    def __init__(self, fetch: Fetch = fetch_nis) -> None:
        self.fetch = fetch
        self.live: dict[int, UpsLive] = {}
        self._last_poll: datetime | None = None

    async def _ask(self, ups: Ups) -> UpsStatus | None:
        try:
            return await self.fetch(ups.host or "", ups.port)
        except UpsUnavailable as exc:
            logger.info("ups_no_answer", ups=ups.name, error=str(exc))
            return None

    @staticmethod
    def _from_gateway(ups: Ups, now: datetime, gateway_ups: dict | None) -> UpsStatus | None:
        rep = (gateway_ups or {}).get(ups.device or "")
        if not isinstance(rep, dict) or not isinstance(rep.get("data"), dict):
            return None
        ts = _parse_ts(rep.get("timestamp"))
        if ts is None or (now - ts).total_seconds() > MQTT_STALE_S:
            return None
        return from_mqtt(rep["data"])

    async def poll(self, session: AsyncSession, now: datetime, gateway_ups: dict | None) -> None:
        if self._last_poll is not None and now - self._last_poll < timedelta(seconds=POLL_EVERY_S):
            return
        self._last_poll = now
        rows = list((await session.execute(select(Ups).where(Ups.enabled.is_(True)).order_by(Ups.id))).scalars())
        apc = [u for u in rows if u.source == "apcupsd"]
        answers = dict(zip((u.id for u in apc), await asyncio.gather(*(self._ask(u) for u in apc)), strict=True))
        for u in rows:
            status = answers.get(u.id) if u.source == "apcupsd" else self._from_gateway(u, now, gateway_ups)
            prev = self.live.get(u.id)
            answered = status is not None and not status.comm_lost
            misses = 0 if answered else (prev.misses + 1 if prev else 1)
            if status is None:
                status = prev.status if prev else None
            online = misses < MISSES_UNREACHABLE and not (status is not None and status.comm_lost)
            self.live[u.id] = UpsLive(
                id=u.id, name=u.name, model=u.model, powers=u.powers, source=u.source, boiler_room=u.boiler_room,
                watts=effective_watts(u), status=status, online=online, misses=misses,
                last_ok=now if answered else (prev.last_ok if prev else None))
            if answered:
                session.add(UpsReading(ups_id=u.id, ts=now, linev=status.linev, bcharge=status.bcharge,
                                       loadpct=status.loadpct, timeleft=status.timeleft, battv=status.battv,
                                       on_battery=status.on_battery))
        for gone in set(self.live) - {u.id for u in rows}:
            del self.live[gone]
        await session.commit()

    def views(self) -> list[UpsView]:
        return [UpsView(id=x.id, name=x.name, battery=MODELS[x.model].battery if x.model in MODELS else None,
                        watts=x.watts, online=x.online, status=x.status) for x in self.live.values()]

    def state(self) -> list[dict]:
        return [x.to_dict() for x in self.live.values()]
