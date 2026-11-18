"""UPS settings API: catalog, CRUD, validation, the single boiler-room UPS, access, history cascade, events."""

from datetime import UTC, datetime

import pytest
from sqlalchemy import func, select

from app.core.security import get_password_hash
from app.models.event import EventLog
from app.models.ups import Ups, UpsReading
from app.models.user import User, UserRole


async def _token(client, db_session, role: UserRole) -> dict:
    name = f"u_{role.value}"
    db_session.add(User(username=name, password_hash=get_password_hash("pass12345"), email=f"{name}@t.com",
                        role=role.value))
    await db_session.commit()
    token = (await client.post("/api/v1/auth/login", json={"username": name, "password": "pass12345"})).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


APC = {"name": "Серверный", "model": "br1200g", "powers": "сервер, роутер", "source": "apcupsd",
       "host": "192.168.55.2", "port": 3551, "enabled": True, "boiler_room": False}
MQTT = {"name": "Котельная", "model": "sua750i", "powers": "щит котельной", "source": "mqtt",
        "device": "ups_kotelnaya", "enabled": True, "boiler_room": True}


@pytest.mark.asyncio
async def test_models_catalog(client, db_session):
    headers = await _token(client, db_session, UserRole.VIEWER)
    r = await client.get("/api/v1/ups/models", headers=headers)
    assert r.status_code == 200
    models = {m["key"]: m for m in r.json()}
    assert set(models) == {"br1200g", "be550g", "sua750i", "other"}
    assert models["br1200g"]["battery"] == "APCRBC124"
    assert models["be550g"]["shape"] == "tower_small"
    assert models["other"]["watts"] is None


@pytest.mark.asyncio
async def test_crud_roundtrip(client, db_session):
    headers = await _token(client, db_session, UserRole.ADMIN)
    r = await client.post("/api/v1/ups", json=APC, headers=headers)
    assert r.status_code == 200, r.text
    ups_id = r.json()["id"]
    listed = (await client.get("/api/v1/ups", headers=headers)).json()
    assert [u["name"] for u in listed] == ["Серверный"]
    assert listed[0]["host"] == "192.168.55.2" and listed[0]["port"] == 3551

    r = await client.put(f"/api/v1/ups/{ups_id}", json={**APC, "powers": "сервер"}, headers=headers)
    assert r.status_code == 200 and r.json()["powers"] == "сервер"

    assert (await client.delete(f"/api/v1/ups/{ups_id}", headers=headers)).status_code == 200
    assert (await client.delete(f"/api/v1/ups/{ups_id}", headers=headers)).status_code == 404
    assert (await client.get("/api/v1/ups", headers=headers)).json() == []


@pytest.mark.asyncio
async def test_validation(client, db_session):
    headers = await _token(client, db_session, UserRole.ADMIN)
    no_host = {**APC, "host": None}
    no_device = {**MQTT, "device": None}
    bad_device = {**MQTT, "device": "UPS Котельная"}
    bad_model = {**APC, "model": "nope"}
    other_no_watts = {**APC, "model": "other"}
    bad_port = {**APC, "port": 70000}
    for body in (no_host, no_device, bad_device, bad_model, other_no_watts, bad_port):
        r = await client.post("/api/v1/ups", json=body, headers=headers)
        assert r.status_code == 422, body
    r = await client.post("/api/v1/ups", json={**APC, "model": "other", "watts": 600}, headers=headers)
    assert r.status_code == 200 and r.json()["watts"] == 600


@pytest.mark.asyncio
async def test_only_one_boiler_room_ups(client, db_session):
    headers = await _token(client, db_session, UserRole.ADMIN)
    first = (await client.post("/api/v1/ups", json={**APC, "boiler_room": True}, headers=headers)).json()
    second = (await client.post("/api/v1/ups", json=MQTT, headers=headers)).json()
    listed = {u["id"]: u for u in (await client.get("/api/v1/ups", headers=headers)).json()}
    assert listed[first["id"]]["boiler_room"] is False
    assert listed[second["id"]]["boiler_room"] is True
    # and back again through PUT
    await client.put(f"/api/v1/ups/{first['id']}", json={**APC, "boiler_room": True}, headers=headers)
    listed = {u["id"]: u for u in (await client.get("/api/v1/ups", headers=headers)).json()}
    assert listed[first["id"]]["boiler_room"] is True and listed[second["id"]]["boiler_room"] is False


@pytest.mark.asyncio
async def test_viewer_cannot_change(client, db_session):
    headers = await _token(client, db_session, UserRole.VIEWER)
    assert (await client.post("/api/v1/ups", json=APC, headers=headers)).status_code == 403
    assert (await client.put("/api/v1/ups/1", json=APC, headers=headers)).status_code == 403
    assert (await client.delete("/api/v1/ups/1", headers=headers)).status_code == 403
    assert (await client.get("/api/v1/ups/models", headers=headers)).status_code == 200


@pytest.mark.asyncio
async def test_delete_cascades_history(client, db_session):
    headers = await _token(client, db_session, UserRole.ADMIN)
    ups_id = (await client.post("/api/v1/ups", json=APC, headers=headers)).json()["id"]
    db_session.add(UpsReading(ups_id=ups_id, ts=datetime.now(UTC), linev=228.0, bcharge=100.0, on_battery=False))
    await db_session.commit()
    await client.delete(f"/api/v1/ups/{ups_id}", headers=headers)
    left = (await db_session.execute(select(func.count()).select_from(UpsReading))).scalar_one()
    assert left == 0
    assert (await db_session.execute(select(func.count()).select_from(Ups))).scalar_one() == 0


@pytest.mark.asyncio
async def test_events_logged(client, db_session):
    headers = await _token(client, db_session, UserRole.ADMIN)
    ups_id = (await client.post("/api/v1/ups", json=APC, headers=headers)).json()["id"]
    await client.put(f"/api/v1/ups/{ups_id}", json={**APC, "name": "Серверная"}, headers=headers)
    await client.delete(f"/api/v1/ups/{ups_id}", headers=headers)
    rows = (await db_session.execute(select(EventLog).order_by(EventLog.id))).scalars().all()
    texts = [e.message for e in rows if e.source == "ups"]
    assert texts == ["ИБП добавлен: Серверный", "ИБП изменён: Серверная", "ИБП удалён: Серверная"]
    assert all(e.user_id is not None for e in rows if e.source == "ups")


# ---------------------------------------------------------------- live state, check, charts, scheme (Task 6)
import asyncio  # noqa: E402
import struct  # noqa: E402
from contextlib import contextmanager  # noqa: E402
from datetime import timedelta  # noqa: E402
from types import SimpleNamespace  # noqa: E402


def _live(id=1, name="Серверный", model="br1200g", boiler_room=False, online=True, status=None, watts=720):
    return {"id": id, "name": name, "model": model, "powers": "сервер", "source": "apcupsd",
            "boiler_room": boiler_room, "watts": watts, "online": online, "misses": 0,
            "last_ok": "2026-11-14T10:00:00+00:00", "status": status}


def _status(**kw):
    base = {"flags": ["ONLINE"], "linev": 228.0, "outputv": None, "bcharge": 100.0, "timeleft": 41.5,
            "loadpct": 12.0, "battv": None, "nompower": None, "selftest": "OK", "battdate": None, "lastxfer": None,
            "numxfers": None, "tonbatt_s": None, "cumonbatt_s": None, "model": "Back-UPS RS 1200MI", "serial": None}
    base.update(kw)
    return base


@contextmanager
def _monitor_state(ups: list[dict]):
    from app.main import app
    app.state.health_monitor = SimpleNamespace(state=SimpleNamespace(ups=ups, active_alarms=[], active_advice=[]))
    try:
        yield
    finally:
        del app.state.health_monitor


@pytest.mark.asyncio
async def test_state_reports_missing_fields_as_null(client, db_session):
    headers = await _token(client, db_session, UserRole.VIEWER)
    with _monitor_state([_live(model="be550g", watts=330, status=_status(linev=None))]):
        body = (await client.get("/api/v1/ups/state", headers=headers)).json()
    u = body[0]
    assert u["model_title"] == "Back-UPS ES 550" and u["battery"] == "APCRBC110"
    assert u["status"]["linev"] is None and u["status"]["battv"] is None
    assert u["status"]["flags"] == ["ONLINE"] and u["online"] is True
    with _monitor_state([_live(online=False, status=None)]):
        u = (await client.get("/api/v1/ups/state", headers=headers)).json()[0]
    assert u["status"] is None and u["online"] is False


@pytest.mark.asyncio
async def test_state_load_watts(client, db_session):
    headers = await _token(client, db_session, UserRole.VIEWER)
    with _monitor_state([_live(status=_status(loadpct=50.0)), _live(id=2, model="other", watts=None,
                                                                    status=_status(loadpct=50.0))]):
        body = (await client.get("/api/v1/ups/state", headers=headers)).json()
    assert body[0]["status"]["load_watts"] == 360.0
    assert body[1]["status"]["load_watts"] is None


async def _serve_nis(text: str):
    async def handle(reader, writer):
        await reader.readexactly(8)
        for line in text.splitlines(keepends=True):
            writer.write(struct.pack(">H", len(line)) + line.encode())
        writer.write(struct.pack(">H", 0))
        await writer.drain()
        writer.close()
    server = await asyncio.start_server(handle, "127.0.0.1", 0)
    return server, server.sockets[0].getsockname()[1]


@pytest.mark.asyncio
async def test_check_apcupsd_ok_and_refused(client, db_session):
    headers = await _token(client, db_session, UserRole.ADMIN)
    server, port = await _serve_nis("MODEL    : Back-UPS RS 1200MI\nSTATUS   : ONLINE\nLINEV    : 228.0 Volts\n")
    async with server:
        r = await client.post("/api/v1/ups/check", headers=headers,
                              json={"source": "apcupsd", "host": "127.0.0.1", "port": port})
    body = r.json()
    assert r.status_code == 200 and body["ok"] is True and body["error"] is None
    assert body["model"] == "Back-UPS RS 1200MI" and body["flags"] == ["ONLINE"] and "linev" in body["fields"]
    r = await client.post("/api/v1/ups/check", headers=headers, json={"source": "apcupsd", "host": "127.0.0.1", "port": port})
    assert r.json()["ok"] is False and r.json()["error"]


@pytest.mark.asyncio
async def test_check_mqtt_age(client, db_session, monkeypatch):
    headers = await _token(client, db_session, UserRole.ADMIN)
    ts = (datetime.now(UTC) - timedelta(seconds=42)).isoformat()

    async def fake_health(_url, _timeout):
        return {"ups": {"ups_kotelnaya": {"timestamp": ts, "data": {"status": ["ONLINE"], "linev": 231.0,
                                                                      "model": "Smart-UPS 750"}}}}

    monkeypatch.setattr("app.api.v1.ups.fetch_gateway_health", fake_health)
    body = (await client.post("/api/v1/ups/check", headers=headers,
                              json={"source": "mqtt", "device": "ups_kotelnaya"})).json()
    assert body["ok"] is True and 40 <= body["age_s"] <= 60 and body["model"] == "Smart-UPS 750"
    body = (await client.post("/api/v1/ups/check", headers=headers, json={"source": "mqtt", "device": "nope"})).json()
    assert body["ok"] is False and body["error"]


@pytest.mark.asyncio
async def test_check_admin_only(client, db_session):
    headers = await _token(client, db_session, UserRole.OPERATOR)
    r = await client.post("/api/v1/ups/check", headers=headers, json={"source": "mqtt", "device": "x"})
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_chart_ups_voltage_gaps(client, db_session):
    headers = await _token(client, db_session, UserRole.VIEWER)
    ups = Ups(name="Серверный", model="br1200g", source="apcupsd", host="h")
    db_session.add(ups)
    await db_session.commit()
    t0 = datetime(2026, 11, 14, 10, 0, tzinfo=UTC)
    for i, v in enumerate((228.0, None, 230.0)):
        db_session.add(UpsReading(ups_id=ups.id, ts=t0 + timedelta(minutes=i), linev=v, bcharge=100.0 - i,
                                  on_battery=False))
    await db_session.commit()
    params = {"start": t0.isoformat(), "end": (t0 + timedelta(minutes=2, seconds=30)).isoformat()}
    body = (await client.get("/api/v1/charts/ChartUpsVoltage", headers=headers, params=params)).json()
    assert [d["label"] for d in body["datasets"]] == ["Серверный"]
    assert body["datasets"][0]["data"] == [228.0, None, 230.0]
    charge = (await client.get("/api/v1/charts/ChartUpsCharge", headers=headers, params=params)).json()
    assert charge["datasets"][0]["data"] == [100.0, 99.0, 98.0]


@pytest.mark.asyncio
async def test_scheme_power_from_boiler_room_ups(client, db_session):
    headers = await _token(client, db_session, UserRole.VIEWER)
    st = _status(flags=["ONBATT"], linev=0.0, bcharge=85.0, timeleft=30.0)
    with _monitor_state([_live(), _live(id=2, name="Котельная", model="sua750i", boiler_room=True, status=st)]):
        body = (await client.get("/api/v1/scheme/state", headers=headers)).json()
    assert body["power"] == {"name": "Котельная", "online": True, "on_battery": True, "linev": 0.0,
                             "bcharge": 85.0, "timeleft": 30.0}


@pytest.mark.asyncio
async def test_scheme_power_null_without_one(client, db_session):
    headers = await _token(client, db_session, UserRole.VIEWER)
    with _monitor_state([_live()]):
        assert (await client.get("/api/v1/scheme/state", headers=headers)).json()["power"] is None
    offline = _live(boiler_room=True, online=False, status=None)
    with _monitor_state([offline]):
        assert (await client.get("/api/v1/scheme/state", headers=headers)).json()["power"] == {
            "name": "Серверный", "online": False, "on_battery": False, "linev": None, "bcharge": None, "timeleft": None}
