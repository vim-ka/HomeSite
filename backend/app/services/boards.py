"""Boards of the system: the ones added in Settings → «Платы» are watched (alarm on silence), the rest are only offered."""

from collections.abc import Iterable
from datetime import UTC, datetime


def _fresh(hb: object, now: datetime, timeout_s: int) -> bool:
    try:
        ts = datetime.fromisoformat(hb["timestamp"])   # type: ignore[index]
    except (KeyError, TypeError, ValueError):
        return False
    return (now - (ts if ts.tzinfo else ts.replace(tzinfo=UTC))).total_seconds() < timeout_s


def detected_boards(gateway_health: dict, known: set[str], now: datetime, timeout_s: int) -> list[dict]:
    """Boards on the air that nobody has added: the settings offer to add them, nothing watches them."""
    return [
        {"mqtt_device_name": name,
         "role": "rf_gateway" if "frames_ok" in (hb.get("data") or {}) else "other"}   # esp32-rf-gateway counts frames
        for name, hb in sorted((gateway_health.get("heartbeats") or {}).items())
        if name not in known and _fresh(hb, now, timeout_s)
    ]


def board_links(gateway_health: dict, boards: Iterable[tuple[str, str]], now: datetime,
                timeout_s: int) -> list[tuple[str, str, bool]]:
    """(MQTT name, title, on the air) of the added boards — for the «board_lost» alarms."""
    heartbeats = gateway_health.get("heartbeats") or {}
    return [(device, title, _fresh(heartbeats.get(device), now, timeout_s)) for device, title in boards]
