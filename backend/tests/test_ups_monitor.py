"""UpsMonitor: polling cadence, history, misses → unreachable, MQTT reports, and its place in the HealthMonitor."""

import asyncio
import struct
import time
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.ups import Ups, UpsReading
from app.services.health_monitor import HealthMonitor
from app.services.ups_client import UpsStatus, UpsUnavailable
from app.services.ups_monitor import MISSES_UNREACHABLE, UpsMonitor

T0 = datetime(2026, 11, 14, 10, 0, tzinfo=UTC)
ONLINE = UpsStatus(flags=frozenset({"ONLINE"}), linev=228.0, bcharge=100.0)


async def _add(db, **kw) -> Ups:
    values = dict(name="Серверный", model="br1200g", source="apcupsd", host="10.0.0.2", port=3551)
    values.update(kw)
    ups = Ups(**values)
    db.add(ups)
    await db.commit()
    return ups


class FakeFetch:
    def __init__(self, answer=ONLINE):
        self.answer = answer
        self.calls: list[tuple[str, int]] = []

    async def __call__(self, host, port, timeout=3.0):
        self.calls.append((host, port))
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


@pytest.mark.asyncio
async def test_polls_once_a_minute(db_session):
    await _add(db_session)
    fetch = FakeFetch()
    mon = UpsMonitor(fetch=fetch)
    await mon.poll(db_session, T0, None)
    await mon.poll(db_session, T0 + timedelta(seconds=30), None)
    assert len(fetch.calls) == 1
    await mon.poll(db_session, T0 + timedelta(seconds=60), None)
    assert len(fetch.calls) == 2


@pytest.mark.asyncio
async def test_reading_written_per_answer(db_session):
    ups = await _add(db_session)
    mon = UpsMonitor(fetch=FakeFetch(UpsStatus(flags=frozenset({"ONBATT"}), bcharge=80.0)))
    await mon.poll(db_session, T0, None)
    row = (await db_session.execute(select(UpsReading))).scalar_one()
    assert row.ups_id == ups.id and row.bcharge == 80.0 and row.linev is None and row.on_battery is True
    assert row.ts.replace(tzinfo=UTC) == T0
    live = mon.live[ups.id]
    assert live.online and live.status.bcharge == 80.0 and live.last_ok == T0


@pytest.mark.asyncio
async def test_three_misses_then_unreachable(db_session):
    ups = await _add(db_session)
    fetch = FakeFetch()
    mon = UpsMonitor(fetch=fetch)
    await mon.poll(db_session, T0, None)
    fetch.answer = UpsUnavailable("gone")
    for i in range(1, MISSES_UNREACHABLE + 1):
        await mon.poll(db_session, T0 + timedelta(minutes=i), None)
        assert mon.live[ups.id].online is (i < MISSES_UNREACHABLE)
    view = mon.views()[0]
    assert view.online is False and view.status == ONLINE      # last answer kept, but not online
    assert (await db_session.execute(select(UpsReading))).scalars().all().__len__() == 1


@pytest.mark.asyncio
async def test_comm_lost_is_unreachable_at_once(db_session):
    ups = await _add(db_session)
    mon = UpsMonitor(fetch=FakeFetch(UpsStatus(flags=frozenset({"COMMLOST"}))))
    await mon.poll(db_session, T0, None)
    assert mon.live[ups.id].online is False


@pytest.mark.asyncio
async def test_dead_host_does_not_stall_other_ups(db_session):
    async def silent(reader, writer):
        await asyncio.sleep(4)
        writer.close()

    async def answering(reader, writer):
        await reader.readexactly(8)
        for line in ("STATUS   : ONLINE\n", "LINEV    : 229.0 Volts\n"):
            writer.write(struct.pack(">H", len(line)) + line.encode())
        writer.write(struct.pack(">H", 0))
        await writer.drain()
        writer.close()

    dead = await asyncio.start_server(silent, "127.0.0.1", 0)
    alive = await asyncio.start_server(answering, "127.0.0.1", 0)
    a = await _add(db_session, name="Молчит", host="127.0.0.1", port=dead.sockets[0].getsockname()[1])
    b = await _add(db_session, name="Отвечает", host="127.0.0.1", port=alive.sockets[0].getsockname()[1])
    async with dead, alive:
        started = time.monotonic()
        mon = UpsMonitor()
        await mon.poll(db_session, T0, None)
        assert time.monotonic() - started < 4.0
    assert mon.live[b.id].online and mon.live[b.id].status.linev == 229.0
    assert mon.live[a.id].misses == 1 and mon.live[a.id].status is None


def _report(age_s: float, **data) -> dict:
    return {"ups_kotelnaya": {"timestamp": (T0 - timedelta(seconds=age_s)).isoformat(),
                              "data": {"status": ["ONLINE"], "linev": 231.0, "uptime": 100, **data}}}


@pytest.mark.asyncio
async def test_mqtt_report_used(db_session):
    ups = await _add(db_session, name="Котельная", model="sua750i", source="mqtt", host=None, device="ups_kotelnaya")
    fetch = FakeFetch()
    mon = UpsMonitor(fetch=fetch)
    await mon.poll(db_session, T0, _report(20))
    assert fetch.calls == []
    assert mon.live[ups.id].online and mon.live[ups.id].status.linev == 231.0
    assert (await db_session.execute(select(UpsReading))).scalar_one().linev == 231.0


@pytest.mark.asyncio
async def test_stale_mqtt_report_goes_unreachable(db_session):
    ups = await _add(db_session, name="Котельная", model="sua750i", source="mqtt", host=None, device="ups_kotelnaya")
    mon = UpsMonitor()
    await mon.poll(db_session, T0, _report(181))
    assert mon.live[ups.id].misses == 1 and mon.live[ups.id].status is None
    for i in (1, 2):
        await mon.poll(db_session, T0 + timedelta(minutes=i), _report(181 + 60 * i))
    assert mon.live[ups.id].online is False
    await mon.poll(db_session, T0 + timedelta(minutes=3), None)       # gateway down: no reports at all
    assert mon.live[ups.id].online is False


@pytest.mark.asyncio
async def test_disabled_and_removed_ups_leave_the_cache(db_session):
    a = await _add(db_session)
    b = await _add(db_session, name="Кабинет", model="be550g", host="10.0.0.3")
    mon = UpsMonitor(fetch=FakeFetch())
    await mon.poll(db_session, T0, None)
    assert set(mon.live) == {a.id, b.id}
    a.enabled = False
    await db_session.execute(delete(Ups).where(Ups.id == b.id))
    await db_session.commit()
    await mon.poll(db_session, T0 + timedelta(minutes=1), None)
    assert mon.live == {} and mon.views() == []


# ---------------------------------------------------------------- inside the HealthMonitor
from tests.test_health_monitor import _with_gateway  # noqa: E402
from tests.test_scheme_service import NOW, gateway, seed  # noqa: E402


def _monitor(engine) -> HealthMonitor:
    return HealthMonitor(async_sessionmaker(engine, expire_on_commit=False), gateway_url="http://127.0.0.1:9")


@pytest.mark.asyncio
async def test_removed_ups_alarms_clear(engine, db_session, monkeypatch):
    await seed(db_session)
    ups = await _add(db_session)
    m = _monitor(engine)
    m.ups = UpsMonitor(fetch=FakeFetch(UpsStatus(flags=frozenset({"ONBATT"}), bcharge=90.0)))
    _with_gateway(m, monkeypatch, gateway())
    for t in (0, 31):
        m._now = lambda t=t: NOW + timedelta(seconds=t)
        await m._check()
    assert f"ups_on_battery:{ups.id}" in [a["code"] for a in m.state.active_alarms]
    assert m.state.ups[0]["status"]["flags"] == ["ONBATT"]

    await db_session.execute(delete(Ups).where(Ups.id == ups.id))
    await db_session.commit()
    for t in (92, 92 + 121):
        m._now = lambda t=t: NOW + timedelta(seconds=t)
        await m._check()
    assert f"ups_on_battery:{ups.id}" not in [a["code"] for a in m.state.active_alarms]
    assert m.state.ups == []


@pytest.mark.asyncio
async def test_ups_error_does_not_break_alarms(engine, db_session, monkeypatch):
    await seed(db_session)
    m = _monitor(engine)
    m._now = lambda: NOW

    async def boom(*_a, **_k):
        raise RuntimeError("ups db gone")

    monkeypatch.setattr(m.ups, "poll", boom)
    _with_gateway(m, monkeypatch, gateway(data={"relays": 0b11, "prs_heat": 1.43, "frost_protect": True}))
    await m._check()
    codes = [a["code"] for a in m.state.active_alarms]
    assert "flag:frost_protect" in codes and "alarm_check_failed" not in codes
