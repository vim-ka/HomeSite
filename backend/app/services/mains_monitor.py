"""MainsMonitor: live state and history of the mains meters — the added boards with the function «Узел учёта сети».

The board (docs/boiler-room/07-wiring.md § 7.7) reports mains_v/hz/a/w/kwh/pf in its ordinary heartbeat. It has no
backup power: a silent meter says nothing about the mains (the UPSes report an outage), it is only a lost board.
"""

import math
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.config import Actuator
from app.models.mains import MainsReading
from app.services.alarm_rules import MeterView
from app.services.boards import fresh

ROLE = "mains_meter"
WRITE_EVERY_S = 60
FIELDS = ("v", "hz", "a", "w", "kwh", "pf")


@dataclass
class MeterLive:
    device: str
    name: str
    description: str
    online: bool
    values: dict[str, float | None]     # FIELDS; all None while it is silent or its PZEM doesn't answer
    kwh_24h: float | None               # consumption over the last 24 h; None until there is a day of history


def _number(x: object) -> float | None:
    return float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) else None


class MainsMonitor:
    def __init__(self) -> None:
        self.live: dict[str, MeterLive] = {}
        self._written: datetime | None = None
        self._day: dict[str, float | None] = {}

    async def _kwh_day_ago(self, session: AsyncSession, device: str, now: datetime) -> float | None:
        day = now - timedelta(hours=24)
        return (await session.execute(
            select(MainsReading.kwh)
            .where(MainsReading.device == device, MainsReading.kwh.is_not(None),
                   MainsReading.ts <= day, MainsReading.ts > day - timedelta(hours=1))
            .order_by(MainsReading.ts.desc()).limit(1))).scalar_one_or_none()

    async def poll(self, session: AsyncSession, now: datetime, gateway_health: dict | None, timeout_s: int) -> None:
        heartbeats = (gateway_health or {}).get("heartbeats") or {}
        boards = (await session.execute(
            select(Actuator.mqtt_device_name, Actuator.name, Actuator.description)
            .where(Actuator.role == ROLE).order_by(Actuator.id))).all()
        write = self._written is None or now - self._written >= timedelta(seconds=WRITE_EVERY_S)
        live: dict[str, MeterLive] = {}
        for device, name, description in boards:
            hb = heartbeats.get(device)
            online = fresh(hb, now, timeout_s)
            data = (hb.get("data") or {}) if online else {}
            values = {f: _number(data.get(f"mains_{f}")) for f in FIELDS}
            if write:
                self._day[device] = await self._kwh_day_ago(session, device, now)
                if any(v is not None for v in values.values()):
                    session.add(MainsReading(device=device, ts=now, **values))
            before, kwh = self._day.get(device), values["kwh"]
            used = round(kwh - before, 2) if kwh is not None and before is not None and kwh >= before else None
            live[device] = MeterLive(device, name, description or "", online, values, used)
        self.live = live
        if write:
            self._written = now
            await session.commit()

    def views(self) -> list[MeterView]:
        return [MeterView(m.device, m.name, m.values["v"]) for m in self.live.values()]

    def state(self) -> list[dict]:
        return [asdict(m) for m in self.live.values()]
