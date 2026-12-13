"""Boards of the system: the ones added in Settings → «Платы» are watched (alarm on silence), the rest are only offered."""

from collections.abc import Iterable
from datetime import UTC, datetime

MQTT_STALE_S = 180    # an esp32-ups board reports once a minute


def fresh(hb: object, now: datetime, timeout_s: int) -> bool:
    try:
        ts = datetime.fromisoformat(hb["timestamp"])   # type: ignore[index]
    except (KeyError, TypeError, ValueError):
        return False
    return (now - (ts if ts.tzinfo else ts.replace(tzinfo=UTC))).total_seconds() < timeout_s


def _guess_role(data: dict) -> str:
    if "frames_ok" in data:         # esp32-rf-gateway counts frames
        return "rf_gateway"
    return "mains_meter" if "mains_v" in data else "other"


def detected_boards(gateway_health: dict, known: set[str], now: datetime, timeout_s: int) -> list[dict]:
    """Boards on the air that nobody has added: the settings offer to add them, nothing watches them."""
    heartbeats, ups = gateway_health.get("heartbeats") or {}, gateway_health.get("ups") or {}
    roles = {name: _guess_role(hb.get("data") or {})
             for name, hb in heartbeats.items() if fresh(hb, now, timeout_s)}
    # an esp32-ups board reports once a minute, the usual timeout would make the offer flicker
    roles |= {name: "ups" for name, rep in ups.items() if fresh(rep, now, max(timeout_s, MQTT_STALE_S))}
    return [{"mqtt_device_name": name, "role": role} for name, role in sorted(roles.items()) if name not in known]


def board_links(gateway_health: dict, boards: Iterable[tuple[str, str]], now: datetime,
                timeout_s: int) -> list[tuple[str, str, bool]]:
    """(MQTT name, title, on the air) of the added boards — for the «board_lost» alarms."""
    heartbeats = gateway_health.get("heartbeats") or {}
    return [(device, title, fresh(heartbeats.get(device), now, timeout_s)) for device, title in boards]
