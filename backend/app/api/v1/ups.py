"""UPS monitoring API: catalog of models and the UPS list in Settings (admin)."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_role
from app.db.session import get_db
from app.models.event import EventLog
from app.models.ups import Ups, UpsReading
from app.models.user import User, UserRole
from app.schemas.ups import UpsModelResponse, UpsRequest, UpsResponse
from app.services.ups_catalog import MODELS

router = APIRouter()
admin = require_role([UserRole.ADMIN])


@router.get("/models", response_model=list[UpsModelResponse], summary="Каталог моделей ИБП")
async def list_models(_user: User = Depends(get_current_user)) -> list[UpsModelResponse]:
    return [UpsModelResponse(**m.__dict__) for m in MODELS.values()]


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
