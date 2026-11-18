"""Internal FastAPI for DeviceGateway — accepts commands from backend, exposes health."""

import hmac
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel

from device_gateway.config import GatewaySettings, get_gateway_settings
from device_gateway.dispatcher import AsyncCommandDispatcher
from device_gateway.publisher import PublishError

import structlog

logger = structlog.get_logger(__name__)


class CommandRequest(BaseModel):
    device_id: str
    params: dict[str, Any]


class SettingsRequest(BaseModel):
    settings: dict[str, str]


class HealthResponse(BaseModel):
    status: str
    mqtt_connected: bool


def create_gateway_api(
    dispatcher: AsyncCommandDispatcher,
    mqtt_connected_fn: Any,
    handler: Any = None,
    publisher: Any = None,
    settings: GatewaySettings | None = None,
) -> FastAPI:
    """Factory: creates internal API with injected dispatcher and health check."""
    _settings = settings or get_gateway_settings()

    app = FastAPI(title="DeviceGateway Internal API", docs_url=None, redoc_url=None)

    def verify_secret(x_internal_secret: str = Header()) -> None:
        if not hmac.compare_digest(x_internal_secret.encode(), _settings.internal_api_secret.encode()):
            raise HTTPException(status_code=403, detail="Invalid internal secret")

    @app.post("/commands")
    async def receive_command(
        payload: CommandRequest,
        _: None = Depends(verify_secret),
    ) -> dict:
        """Accept a command from the backend and queue it for MQTT dispatch."""
        for key, value in payload.params.items():
            await dispatcher.add_param(payload.device_id, key, value)

        logger.info(
            "command_received",
            device_id=payload.device_id,
            params=list(payload.params.keys()),
        )
        return {"queued": True, "device_id": payload.device_id}

    async def publish_now(device_id: str, params: dict[str, str]) -> None:
        """Bypass debounce for one-shot commands; surface broker problems as 503."""
        if publisher is None:
            raise HTTPException(status_code=503, detail="publisher not available")
        try:
            await publisher.publish_grouped(device_id, params)
        except PublishError as e:
            raise HTTPException(status_code=503, detail=f"MQTT publish failed: {e}") from e

    @app.post("/settings")
    async def receive_settings(
        payload: SettingsRequest,
        _: None = Depends(verify_secret),
    ) -> dict:
        """Accept settings update. Maps config_key → device via prefix from heating_circuits."""
        from device_gateway.config_db import load_device_prefixes
        from device_gateway.sync import route_key

        prefixes = await load_device_prefixes(_settings.database_url)
        dispatched = 0
        unrouted: list[str] = []

        for config_key, value in payload.settings.items():
            mqtt_device = route_key(config_key, prefixes)
            if mqtt_device is None:
                unrouted.append(config_key)
                continue
            await dispatcher.add_param(mqtt_device, config_key, value)
            dispatched += 1

        logger.info(
            "settings_dispatched",
            total_keys=len(payload.settings),
            dispatched=dispatched,
            unrouted=unrouted,
        )

        return {
            "status": "ok",
            "dispatched": dispatched,
            "unrouted": unrouted,
            "mqtt_connected": mqtt_connected_fn(),
        }

    @app.get("/health")
    async def health() -> dict:
        """Health check — reports MQTT status, heartbeats, and pending commands."""
        connected = mqtt_connected_fn() and (publisher is None or publisher.is_connected)
        heartbeats = {}
        if handler:
            heartbeats = {
                name: {
                    "timestamp": hb["timestamp"].isoformat(),
                    "data": hb.get("data", {}),
                }
                for name, hb in handler.heartbeats.items()
            }

        ups = {}
        if handler:
            ups = {
                name: {"timestamp": rep["timestamp"].isoformat(), "data": rep["data"]}
                for name, rep in getattr(handler, "ups_reports", {}).items()
            }

        return {
            "status": "ok" if connected else "degraded",
            "mqtt_connected": connected,
            "heartbeats": heartbeats,
            "ups": ups,
            "queued_commands": dispatcher.queued_count,
            "pending_commands": dispatcher.awaiting_ack_count,
            "unsynced_commands": dispatcher.unsynced_count,
            "sync": dispatcher.sync_status(),
            "last_publish_error": dispatcher.last_publish_error,
        }

    @app.post("/retry-unsynced")
    async def retry_unsynced(
        _: None = Depends(verify_secret),
    ) -> dict:
        """Re-send all unsynced commands by re-reading values from config_kv."""
        if not dispatcher.unsynced:
            return {"retried": 0}

        from device_gateway.config_db import load_config_from_db

        all_kv = await load_config_from_db(_settings.database_url)
        retried = 0

        for device_id, keys in list(dispatcher.unsynced.items()):
            for key in list(keys):
                value = all_kv.get(key)
                if value is not None:
                    await dispatcher.add_param(device_id, key, value)
                    retried += 1

        logger.info("retry_unsynced", retried=retried)
        return {"retried": retried}

    @app.post("/scan-sensors")
    async def scan_sensors(
        payload: CommandRequest,
        _: None = Depends(verify_secret),
    ) -> dict:
        """Send scan_sensors command and wait for MQTT response."""
        if handler is None:
            raise HTTPException(status_code=503, detail="handler not available")

        device_id = payload.device_id

        # Register the waiter first, then send the command directly (bypass debounce)
        handler.begin_scan(device_id)
        await publish_now(device_id, {"scan_sensors": "1"})

        # Wait for response on home/devices/{device_id}/sensors
        result = await handler.wait_for_scan(device_id, timeout=10.0)
        if result is None:
            raise HTTPException(status_code=504, detail="Device did not respond")

        return {"device_id": device_id, "sensors": result}

    @app.post("/sensor-assign")
    async def sensor_assign(
        payload: CommandRequest,
        _: None = Depends(verify_secret),
    ) -> dict:
        """Send sensor_assign command: params must have 'address' and 'name'."""
        address = payload.params.get("address", "")
        name = payload.params.get("name", "")
        if not address or not name:
            raise HTTPException(status_code=400, detail="address and name required")

        await publish_now(payload.device_id, {"sensor_assign": f"{address}:{name}"})
        return {"status": "ok"}

    @app.post("/sensor-remove")
    async def sensor_remove(
        payload: CommandRequest,
        _: None = Depends(verify_secret),
    ) -> dict:
        """Send sensor_remove command: params must have 'address'."""
        address = payload.params.get("address", "")
        if not address:
            raise HTTPException(status_code=400, detail="address required")

        await publish_now(payload.device_id, {"sensor_remove": address})
        return {"status": "ok"}

    @app.post("/sensor-offset")
    async def sensor_offset(
        payload: CommandRequest,
        _: None = Depends(verify_secret),
    ) -> dict:
        """Push a calibration offset to the device.

        params: {sensor_name, datatype_code, value}
        MQTT payload: {"sensor_offset": "sensor_name:datatype_code:value"}
        """
        sensor_name = payload.params.get("sensor_name", "")
        datatype_code = payload.params.get("datatype_code", "")
        value = payload.params.get("value")
        if not sensor_name or not datatype_code or value is None:
            raise HTTPException(
                status_code=400,
                detail="sensor_name, datatype_code, value required",
            )

        await publish_now(
            payload.device_id,
            {"sensor_offset": f"{sensor_name}:{datatype_code}:{value}"},
        )
        return {"status": "ok"}

    # Telemetry the backend forwards to a controller (the house average for the room correction)
    TELEMETRY_KEYS = {"indoor_temp"}

    @app.post("/telemetry")
    async def telemetry(
        payload: CommandRequest,
        _: None = Depends(verify_secret),
    ) -> dict:
        """Publish telemetry right away: not queued, no ack, not retained. Settings never go this way."""
        if not payload.params or set(payload.params) - TELEMETRY_KEYS:
            raise HTTPException(status_code=422, detail=f"only {sorted(TELEMETRY_KEYS)} may be sent as telemetry")
        if handler is None or not await handler.publish_telemetry(payload.device_id, dict(payload.params)):
            raise HTTPException(status_code=503, detail="MQTT not connected")
        return {"published": True}

    @app.post("/reload-mqtt")
    async def reload_mqtt(
        _: None = Depends(verify_secret),
    ) -> dict:
        """Re-read MQTT settings from config_kv and reconnect."""
        if handler is None:
            return {"reloaded": False, "error": "handler not available"}

        from device_gateway.config_db import load_mqtt_from_db

        db_mqtt = await load_mqtt_from_db(_settings.database_url)
        if not db_mqtt.get("mqtt_host"):
            return {"reloaded": False, "error": "no mqtt settings in database"}

        # Build updated settings
        new_settings = _settings.model_copy()
        new_settings.mqtt_broker_host = db_mqtt["mqtt_host"]
        new_settings.mqtt_broker_port = int(db_mqtt.get("mqtt_port", _settings.mqtt_broker_port))
        new_settings.mqtt_username = db_mqtt.get("mqtt_user", "")
        new_settings.mqtt_password = db_mqtt.get("mqtt_pass", "")
        if db_mqtt.get("mqtt_topic_prefix"):
            new_settings.mqtt_topic_prefix = db_mqtt["mqtt_topic_prefix"]

        # Publisher shares the handler's connection, so it follows the reconnect
        handler.reload_settings(new_settings)

        return {"reloaded": True}

    return app
