from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models.config import Actuator
from app.services.alarm_rules import AlarmTracker, evaluate, unknown
from app.services.boards import board_links, detected_boards
from app.services.sms_policy import category
from app.services.ups_catalog import live_view
from tests.test_alarm_rules import snap

NOW = datetime(2026, 12, 12, 18, 0, tzinfo=UTC)


def hb(age_s, **data):
    return {"timestamp": (NOW - timedelta(seconds=age_s)).isoformat(), "data": data}


def test_only_boards_on_the_air_that_nobody_added_are_offered():
    health = {"heartbeats": {"boiler_unit": hb(1, uptime=5), "rf-gateway": hb(10, frames_ok=7),
                             "silent": hb(100), "broken": {"timestamp": "?"}, "odd": None}}
    assert detected_boards(health, {"boiler_unit"}, NOW, 60) == [
        {"mqtt_device_name": "rf-gateway", "role": "rf_gateway"}]
    assert detected_boards({}, set(), NOW, 60) == []


def test_links_of_the_added_boards():
    health = {"heartbeats": {"rf-gateway": hb(10)}}
    assert board_links(health, [("rf-gateway", "RF-шлюз"), ("lab", "Стенд")], NOW, 60) == [
        ("rf-gateway", "RF-шлюз", True), ("lab", "Стенд", False)]


def test_a_silent_added_board_raises_an_alarm_after_a_minute():
    t = AlarmTracker()
    s = snap(boards=[("rf-gateway", "RF-шлюз", False)])
    t.update([a for a in evaluate(s, set()) if a.code.startswith("board_lost")], NOW)
    assert t.active == {}
    raised, _ = t.update([a for a in evaluate(s, set()) if a.code.startswith("board_lost")], NOW + timedelta(seconds=60))
    assert [(a.level, a.text, category(a)) for a in raised] == [("ERROR", "Нет связи с платой «RF-шлюз»", "link")]


def test_gateway_down_says_nothing_about_a_board():
    s = snap(boards=[("rf-gateway", "RF-шлюз", False)], services={"gateway": False, "mqtt": True})
    assert not [a for a in evaluate(s, set()) if a.code.startswith("board_lost")]
    assert "board_lost:rf-gateway" in unknown(s)


def test_a_ups_that_never_answered_is_not_online():
    live = {"id": 1, "name": "Котельная", "model": "sua750i", "source": "mqtt", "online": True, "status": None}
    assert live_view(live)["online"] is False
    assert live_view({**live, "status": {"flags": ["ONLINE"]}})["online"] is True


@pytest.mark.asyncio
async def test_removing_a_board_stops_watching_it(engine, db_session, monkeypatch):
    from tests.test_health_monitor import _monitor, _with_gateway, gateway, seed

    await seed(db_session)
    db_session.add(Actuator(name="RF-шлюз", mqtt_device_name="rf-gateway", role="rf_gateway"))
    await db_session.commit()
    m = _monitor(engine)
    _with_gateway(m, monkeypatch, gateway())
    start = datetime.now(UTC)
    for s in (0, 61):
        m._now = lambda s=s: start + timedelta(seconds=s)
        await m._check()
    assert "board_lost:rf-gateway" in m.alarms.active
    await db_session.delete((await db_session.execute(
        select(Actuator).where(Actuator.mqtt_device_name == "rf-gateway"))).scalar_one())
    await db_session.commit()
    await m._check()
    assert "board_lost:rf-gateway" not in m.alarms.active
