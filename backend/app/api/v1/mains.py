"""Mains meters (added boards with the function «Узел учёта сети»): live readings for the site."""

from fastapi import APIRouter, Depends, Request

from app.api.deps import get_current_user
from app.models.user import User

router = APIRouter()


@router.get("/state", summary="Узлы учёта сети (все роли): напряжение, ток, мощность, кВт·ч; нет данных — null")
async def mains_state(request: Request, _user: User = Depends(get_current_user)) -> list[dict]:
    monitor = getattr(request.app.state, "health_monitor", None)
    return list(getattr(monitor.state, "mains", [])) if monitor else []
