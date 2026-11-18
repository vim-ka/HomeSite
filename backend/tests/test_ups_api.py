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
