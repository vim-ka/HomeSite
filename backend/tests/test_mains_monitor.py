"""Mains meter: live state from the heartbeat, history, 24 h consumption, voltage alarms, charts."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.config import Actuator
from app.models.mains import MainsReading
from app.repositories.chart_repository import ChartRepository
from app.services.alarm_rules import MeterView, evaluate, unknown
from app.services.boards import detected_boards
from app.services.chart_service import ChartService
from app.services.health_monitor import HealthMonitor
from app.services.mains_monitor import MainsMonitor
from app.services.sms_policy import category
from tests.test_alarm_rules import snap
from tests.test_health_monitor import _with_gateway
from tests.test_scheme_service import NOW, gateway, seed

T0 = datetime(2026, 12, 13, 10, 0, tzinfo=UTC)
DATA = {"mains_v": 229.4, "mains_hz": 50.0, "mains_a": 4.1, "mains_w": 900.0, "mains_kwh": 120.5, "mains_pf": 0.96,
        "uptime": 100}


def _health(at: datetime, **data) -> dict:
    return {"heartbeats": {"panel_meter": {"timestamp": at.isoformat(), "data": {**DATA, **data}}}}


async def _add(db) -> None:
    db.add(Actuator(name="Щиток", mqtt_device_name="panel_meter", role="mains_meter"))
    await db.commit()


@pytest.mark.asyncio
async def test_live_every_poll_history_once_a_minute(db_session):
    await _add(db_session)
    mon = MainsMonitor()
    for s in (0, 30, 60):
        await mon.poll(db_session, T0 + timedelta(seconds=s), _health(T0 + timedelta(seconds=s), mains_v=230.0 + s), 60)
        assert mon.live["panel_meter"].values["v"] == 230.0 + s
    rows = (await db_session.execute(select(MainsReading).order_by(MainsReading.ts))).scalars().all()
    assert [(r.device, r.v, r.w) for r in rows] == [("panel_meter", 230.0, 900.0), ("panel_meter", 290.0, 900.0)]


@pytest.mark.asyncio
async def test_silent_board_or_dead_pzem_has_no_values(db_session):
    await _add(db_session)
    mon = MainsMonitor()
    await mon.poll(db_session, T0, _health(T0 - timedelta(seconds=61)), 60)
    assert mon.live["panel_meter"].online is False and mon.views()[0].voltage is None
    dead = {"heartbeats": {"panel_meter": {"timestamp": T0.isoformat(), "data": {"uptime": 5, "mains_v": "nan"}}}}
    await mon.poll(db_session, T0 + timedelta(seconds=1), dead, 60)
    assert mon.live["panel_meter"].online is True and mon.views()[0].voltage is None
    assert (await db_session.execute(select(MainsReading))).first() is None


@pytest.mark.asyncio
async def test_consumption_needs_a_full_day_and_survives_a_counter_reset(db_session):
    await _add(db_session)
    db_session.add(MainsReading(device="panel_meter", ts=T0 - timedelta(hours=23), kwh=100.0))
    await db_session.commit()
    mon = MainsMonitor()
    await mon.poll(db_session, T0, _health(T0), 60)
    assert mon.live["panel_meter"].kwh_24h is None
    later = T0 + timedelta(hours=1, minutes=1)
    await mon.poll(db_session, later, _health(later), 60)
    assert mon.live["panel_meter"].kwh_24h == 20.5
    await mon.poll(db_session, later, _health(later, mains_kwh=0.1), 60)
    assert mon.live["panel_meter"].kwh_24h is None


def _voltage(v, active=frozenset(), **settings):
    s = snap(mains=[MeterView("panel_meter", "Щиток", v)], settings={**snap().settings, **settings})
    return [a for a in evaluate(s, set(active)) if a.code == "mains_voltage:panel_meter"], unknown(s)


def test_voltage_alarm_limits_hysteresis_and_unknown():
    code = "mains_voltage:panel_meter"
    high = _voltage(262.0)[0][0]
    assert high.level == "ERROR" and high.text == "Высокое напряжение в сети: 262 В («Щиток»)" and category(high) == "power"
    assert _voltage(190.0)[0][0].text.startswith("Низкое")
    assert not _voltage(230.0)[0] and not _voltage(208.0)[0] and not _voltage(252.0)[0]
    assert _voltage(208.0, {code})[0] and not _voltage(211.0, {code})[0]
    assert _voltage(240.0, mains_voltage_max="238")[0]
    none, held = _voltage(None, {code})
    assert not none and code in held


@pytest.mark.asyncio
async def test_alarm_in_the_monitor_goes_with_the_board(engine, db_session, monkeypatch):
    await seed(db_session)
    await _add(db_session)
    m = HealthMonitor(async_sessionmaker(engine, expire_on_commit=False), gateway_url="http://127.0.0.1:9")
    for t in (0, 61):
        now = NOW + timedelta(seconds=t)
        m._now = lambda now=now: now
        health = await gateway()()
        health["heartbeats"] |= _health(now, mains_v=262.0)["heartbeats"]

        async def fetch(health=health):
            return health
        _with_gateway(m, monkeypatch, fetch)
        await m._check()
    assert "mains_voltage:panel_meter" in [a["code"] for a in m.state.active_alarms]
    assert m.state.mains[0]["values"]["v"] == 262.0
    await db_session.execute(delete(Actuator).where(Actuator.mqtt_device_name == "panel_meter"))
    await db_session.commit()
    await m._check()
    assert "mains_voltage:panel_meter" not in [a["code"] for a in m.state.active_alarms]
    assert m.state.mains == []


@pytest.mark.asyncio
async def test_chart_per_meter(db_session):
    await _add(db_session)
    db_session.add_all([MainsReading(device="panel_meter", ts=T0, w=900.0, v=230.0),
                        MainsReading(device="panel_meter", ts=T0 + timedelta(minutes=5), w=None, v=231.0)])
    await db_session.commit()
    chart = ChartService(ChartRepository(db_session))
    data = await chart.get_chart_data("ChartMainsPower", T0 - timedelta(hours=1), T0 + timedelta(hours=1))
    assert data["datasets"] == [{"label": "Щиток", "data": [900.0, None]}] and len(data["labels"]) == 2


def test_detected_meter_and_ups_board_know_their_function():
    health = {**_health(T0), "ups": {"ups_kotelnaya": {"timestamp": (T0 - timedelta(seconds=90)).isoformat(), "data": {}}}}
    assert detected_boards(health, set(), T0, 60) == [
        {"mqtt_device_name": "panel_meter", "role": "mains_meter"}, {"mqtt_device_name": "ups_kotelnaya", "role": "ups"}]
    assert detected_boards(health, {"panel_meter", "ups_kotelnaya"}, T0, 60) == []


@pytest.mark.asyncio
async def test_state_endpoint_needs_login(client):
    assert (await client.get("/api/v1/mains/state")).status_code == 401
