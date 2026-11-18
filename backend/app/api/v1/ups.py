"""UPS monitoring API: catalog of models and the UPS list in Settings (admin)."""

from dataclasses import fields as dc_fields
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_role
from app.db.session import get_db
from app.models.event import EventLog
from app.models.ups import Ups, UpsReading
from app.models.user import User, UserRole
from app.core.config import get_settings
from app.repositories.settings_repository import SettingsRepository
from app.schemas.ups import UpsCheckRequest, UpsModelResponse, UpsRequest, UpsResponse
from app.services.scheme_service import fetch_gateway_health
from app.services.ups_catalog import MODELS, live_view
from app.services.ups_client import UpsStatus, UpsUnavailable, fetch_nis, from_mqtt
from app.services.ups_monitor import MQTT_STALE_S

router = APIRouter()
admin = require_role([UserRole.ADMIN])


@router.get("/models", response_model=list[UpsModelResponse], summary="Каталог моделей ИБП")
async def list_models(_user: User = Depends(get_current_user)) -> list[UpsModelResponse]:
    return [UpsModelResponse(**m.__dict__) for m in MODELS.values()]


@router.get("/state", summary="Живое состояние ИБП (все роли): режим, заряд, напряжение; нет данных — null")
async def ups_state(request: Request, _user: User = Depends(get_current_user)) -> list[dict]:
    monitor = getattr(request.app.state, "health_monitor", None)
    return [live_view(x) for x in (getattr(monitor.state, "ups", []) if monitor else [])]


def _fields(st: UpsStatus) -> list[str]:
    return [f.name for f in dc_fields(st) if f.name != "flags" and getattr(st, f.name) is not None]


@router.post("/check", summary="Проверить связь с ИБП (admin): apcupsd — разовый опрос, ESP32 — последний отчёт")
async def check_ups(body: UpsCheckRequest, _user: User = Depends(admin), db: AsyncSession = Depends(get_db)) -> dict:
    if body.source == "apcupsd":
        if not (body.host or "").strip():
            return {"ok": False, "error": "не указан адрес", "model": None, "flags": [], "fields": []}
        try:
            st = await fetch_nis(body.host.strip(), body.port)
        except UpsUnavailable as exc:
            return {"ok": False, "error": f"нет ответа apcupsd ({exc})", "model": None, "flags": [], "fields": []}
        return {"ok": not st.comm_lost, "error": "apcupsd не видит ИБП (COMMLOST)" if st.comm_lost else None,
                "model": st.model, "flags": sorted(st.flags), "fields": _fields(st)}
    kv = await SettingsRepository(db).get_all()
    url = kv.get("device_gateway_url") or get_settings().device_gateway_url
    health = await fetch_gateway_health(url, 3.0)
    if health is None:
        return {"ok": False, "error": "шлюз устройств недоступен", "model": None, "flags": [], "fields": [], "age_s": None}
    rep = (health.get("ups") or {}).get(body.device or "")
    if not isinstance(rep, dict) or not isinstance(rep.get("data"), dict):
        return {"ok": False, "error": f"от «{body.device}» не было ни одного отчёта", "model": None, "flags": [],
                "fields": [], "age_s": None}
    try:
        ts = datetime.fromisoformat(rep["timestamp"])
        age = int((datetime.now(UTC) - (ts if ts.tzinfo else ts.replace(tzinfo=UTC))).total_seconds())
    except (KeyError, TypeError, ValueError):
        age = None
    st = from_mqtt(rep["data"])
    stale = age is None or age > MQTT_STALE_S
    error = "последний отчёт старше 3 минут" if stale else ("плата не видит ИБП (COMMLOST)" if st.comm_lost else None)
    return {"ok": error is None, "error": error, "model": st.model, "flags": sorted(st.flags), "fields": _fields(st),
            "age_s": age}


@router.get("", response_model=list[UpsResponse], summary="ИБП в настройках (admin)")
async def list_ups(_user: User = Depends(admin), db: AsyncSession = Depends(get_db)) -> list[Ups]:
    return list((await db.execute(select(Ups).order_by(Ups.id))).scalars())


async def _only_boiler_room(db: AsyncSession, keep_id: int) -> None:
    """At most one UPS is «the boiler room UPS» (shown on the scheme)."""
    await db.execute(update(Ups).where(Ups.id != keep_id).values(boiler_room=False))


@router.post("", response_model=UpsResponse, summary="Добавить ИБП (admin)")
async def create_ups(body: UpsRequest, user: User = Depends(admin), db: AsyncSession = Depends(get_db)) -> Ups:
    ups = Ups(**body.model_dump())
    db.add(ups)
    await db.flush()
    if ups.boiler_room:
        await _only_boiler_room(db, ups.id)
    db.add(EventLog(level="INFO", source="ups", message=f"ИБП добавлен: {ups.name}", user_id=user.id))
    await db.commit()
    await db.refresh(ups)
    return ups


async def _get(db: AsyncSession, ups_id: int) -> Ups:
    ups = await db.get(Ups, ups_id)
    if ups is None:
        raise HTTPException(status_code=404, detail="ИБП не найден")
    return ups


@router.put("/{ups_id}", response_model=UpsResponse, summary="Изменить ИБП (admin)")
async def update_ups(ups_id: int, body: UpsRequest, user: User = Depends(admin),
                     db: AsyncSession = Depends(get_db)) -> Ups:
    ups = await _get(db, ups_id)
    for key, value in body.model_dump().items():
        setattr(ups, key, value)
    if ups.boiler_room:
        await _only_boiler_room(db, ups.id)
    db.add(EventLog(level="INFO", source="ups", message=f"ИБП изменён: {ups.name}", user_id=user.id))
    await db.commit()
    await db.refresh(ups)
    return ups


@router.delete("/{ups_id}", summary="Удалить ИБП и его историю (admin)")
async def delete_ups(ups_id: int, user: User = Depends(admin), db: AsyncSession = Depends(get_db)) -> dict:
    ups = await _get(db, ups_id)
    name = ups.name
    await db.execute(delete(UpsReading).where(UpsReading.ups_id == ups_id))
    await db.delete(ups)
    db.add(EventLog(level="INFO", source="ups", message=f"ИБП удалён: {name}", user_id=user.id))
    await db.commit()
    return {"status": "ok"}
