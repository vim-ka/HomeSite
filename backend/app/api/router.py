from fastapi import APIRouter, Depends

from app.api.deps import get_current_user

from app.api.v1.alarms import router as alarms_router
from app.api.v1.auth import router as auth_router
from app.api.v1.catalog import router as catalog_router
from app.api.v1.charts import router as chart_router
from app.api.v1.events import router as event_router
from app.api.v1.internal import router as internal_router
from app.api.v1.mains import router as mains_router
from app.api.v1.scheme import router as scheme_router
from app.api.v1.sensors import router as sensor_router
from app.api.v1.settings import router as settings_router
from app.api.v1.sms import router as sms_router
from app.api.v1.ups import router as ups_router
from app.api.v1.ws import router as ws_router

api_v1_router = APIRouter(prefix="/api/v1")

api_v1_router.include_router(auth_router, prefix="/auth", tags=["auth"])
api_v1_router.include_router(alarms_router, prefix="/alarms", tags=["alarms"])
api_v1_router.include_router(catalog_router, prefix="/catalog", tags=["catalog"])
api_v1_router.include_router(sensor_router, prefix="/sensors", tags=["sensors"])
api_v1_router.include_router(scheme_router, prefix="/scheme", tags=["scheme"])
# Charts and events expose history, usernames and settings changes — login required
api_v1_router.include_router(
    chart_router, prefix="/charts", tags=["charts"], dependencies=[Depends(get_current_user)]
)
api_v1_router.include_router(settings_router, prefix="/settings", tags=["settings"])
api_v1_router.include_router(ws_router, prefix="/ws", tags=["websocket"])
api_v1_router.include_router(
    event_router, prefix="/events", tags=["events"], dependencies=[Depends(get_current_user)]
)
# the phone authenticates with its own SMS key, not a login
api_v1_router.include_router(sms_router, prefix="/sms", tags=["sms"])
api_v1_router.include_router(ups_router, prefix="/ups", tags=["ups"])
api_v1_router.include_router(mains_router, prefix="/mains", tags=["mains"])
api_v1_router.include_router(internal_router, prefix="/internal", tags=["internal"])
