"""apcupsd NIS (port 3551 protocol): frames of 2-byte big-endian length + text, «status» → one line per frame."""

import asyncio
import struct
from datetime import UTC, datetime

from .scenarios import Fleet

_UNITS = [("linev", "LINEV", "Volts"), ("outputv", "OUTPUTV", "Volts"), ("loadpct", "LOADPCT", "Percent"),
          ("bcharge", "BCHARGE", "Percent"), ("timeleft", "TIMELEFT", "Minutes"), ("battv", "BATTV", "Volts")]


def nis_text(state: dict, name: str) -> str:
    now = datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S +0000")
    lines = ["APC      : 001,036,0866", f"DATE     : {now}", f"UPSNAME  : {name}"]
    if state.get("model"):
        lines.append(f"MODEL    : {state['model']}")
    lines.append(f"STATUS   : {' '.join(state['flags'])}")
    for key, label, unit in _UNITS:
        if state.get(key) is not None:
            lines.append(f"{label:<9}: {state[key]:.1f} {unit}")
    for key, label in (("selftest", "SELFTEST"), ("battdate", "BATTDATE")):
        if state.get(key):
            lines.append(f"{label:<9}: {state[key]}")
    lines.append(f"END APC  : {now}")
    return "".join(line + "\n" for line in lines)


async def serve_nis(host: str, port: int, name: str, fleet: Fleet) -> asyncio.Server:
    async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            length = struct.unpack(">H", await reader.readexactly(2))[0]
            cmd = (await reader.readexactly(length)).decode(errors="replace")
            if cmd == "status":
                for line in nis_text(fleet.state(name, datetime.now(UTC)), name).splitlines(keepends=True):
                    writer.write(struct.pack(">H", len(line)) + line.encode())
            writer.write(struct.pack(">H", 0))
            await writer.drain()
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            writer.close()

    return await asyncio.start_server(handle, host, port)
