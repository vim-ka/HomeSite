"""UPS data sources brought to one UpsStatus: apcupsd's NIS (network information server) and the ESP32 MQTT report.

NIS: every message is a 2-byte big-endian length + text; the client sends "status", the server answers with one
"KEY : value" line per message and ends with a zero length. from_mqtt() is the contract firmware/esp32-ups follows.
"""

import asyncio
import re
import struct
from dataclasses import dataclass
from typing import Any

_NUMBER = re.compile(r"^\s*(-?\d+(?:\.\d+)?)")


@dataclass(frozen=True)
class UpsStatus:
    flags: frozenset[str] = frozenset()
    linev: float | None = None
    outputv: float | None = None
    bcharge: float | None = None
    timeleft: float | None = None          # minutes
    loadpct: float | None = None
    battv: float | None = None
    nompower: int | None = None
    selftest: str | None = None
    battdate: str | None = None
    lastxfer: str | None = None
    numxfers: int | None = None
    tonbatt_s: int | None = None
    cumonbatt_s: int | None = None
    model: str | None = None
    serial: str | None = None

    @property
    def on_battery(self) -> bool:
        return "ONBATT" in self.flags

    @property
    def comm_lost(self) -> bool:
        return "COMMLOST" in self.flags


class UpsUnavailable(Exception):
    """The UPS (its apcupsd) did not answer: refused, timed out, dropped the connection or sent garbage."""


def _num(value: str) -> float | None:
    m = _NUMBER.match(value)
    return float(m.group(1)) if m else None


def _int(value: str) -> int | None:
    n = _num(value)
    return int(n) if n is not None else None


_FLOAT_KEYS = {"LINEV": "linev", "OUTPUTV": "outputv", "BCHARGE": "bcharge", "TIMELEFT": "timeleft",
               "LOADPCT": "loadpct", "BATTV": "battv"}
_INT_KEYS = {"NOMPOWER": "nompower", "NUMXFERS": "numxfers", "TONBATT": "tonbatt_s", "CUMONBATT": "cumonbatt_s"}
_STR_KEYS = {"SELFTEST": "selftest", "BATTDATE": "battdate", "LASTXFER": "lastxfer", "MODEL": "model",
             "SERIALNO": "serial"}


def parse_nis(text: str) -> UpsStatus:
    """apcupsd «status» text → UpsStatus; numbers are taken from the start of a value ("228.0 Volts")."""
    fields: dict[str, Any] = {}
    for line in text.splitlines():
        key, sep, value = line.partition(":")
        if not sep:
            continue
        key, value = key.strip(), value.strip()
        if key == "STATUS":
            value = value.replace("SHUTTING DOWN", "SHUTTING_DOWN")
            fields["flags"] = frozenset(value.split())
        elif key in _FLOAT_KEYS:
            fields[_FLOAT_KEYS[key]] = _num(value)
        elif key in _INT_KEYS:
            fields[_INT_KEYS[key]] = _int(value)
        elif key in _STR_KEYS and value:
            fields[_STR_KEYS[key]] = value
    return UpsStatus(**fields)


async def _exchange(host: str, port: int) -> str:
    reader, writer = await asyncio.open_connection(host, port)
    try:
        writer.write(struct.pack(">H", 6) + b"status")
        await writer.drain()
        lines: list[str] = []
        while True:
            length = struct.unpack(">H", await reader.readexactly(2))[0]
            if length == 0:
                return "".join(lines)
            lines.append((await reader.readexactly(length)).decode(errors="replace"))
    finally:
        writer.close()


async def fetch_nis(host: str, port: int, timeout: float = 3.0) -> UpsStatus:
    """One «status» request to apcupsd; the whole exchange is bounded by `timeout` seconds."""
    try:
        text = await asyncio.wait_for(_exchange(host, port), timeout)
    except (OSError, asyncio.TimeoutError, asyncio.IncompleteReadError, struct.error) as exc:
        raise UpsUnavailable(f"{host}:{port}: {exc.__class__.__name__}") from exc
    return parse_nis(text)


def _f(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _s(value: Any) -> str | None:
    return value if isinstance(value, str) and value else None


def from_mqtt(data: dict) -> UpsStatus:
    """The ESP32 report (home/devices/<node>/ups) → UpsStatus; a field of a wrong type becomes None."""
    status = data.get("status")
    flags = frozenset(f for f in status if isinstance(f, str)) if isinstance(status, list) else frozenset()
    uptime, since = _f(data.get("uptime")), _f(data.get("onbatt_since"))
    tonbatt = int(uptime - since) if "ONBATT" in flags and uptime is not None and since is not None else None
    return UpsStatus(
        flags=flags, linev=_f(data.get("linev")), outputv=_f(data.get("outputv")), bcharge=_f(data.get("bcharge")),
        timeleft=_f(data.get("timeleft")), loadpct=_f(data.get("loadpct")), battv=_f(data.get("battv")),
        selftest=_s(data.get("selftest")), battdate=_s(data.get("battdate")), model=_s(data.get("model")),
        serial=_s(data.get("serial")), tonbatt_s=tonbatt)
