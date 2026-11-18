"""UPS data sources: apcupsd NIS text and protocol, the ESP32 MQTT report (contract for firmware/esp32-ups)."""

import asyncio
import struct
import time

import pytest

from app.services.ups_client import UpsUnavailable, fetch_nis, from_mqtt, parse_nis

BACK_UPS_PRO = """APC      : 001,036,0866
DATE     : 2026-11-14 10:00:00 +0300
UPSNAME  : serverny
MODEL    : Back-UPS RS 1200MI
STATUS   : ONLINE
LINEV    : 228.0 Volts
LOADPCT  : 12.0 Percent
BCHARGE  : 100.0 Percent
TIMELEFT : 41.5 Minutes
OUTPUTV  : 230.0 Volts
BATTV    : 27.1 Volts
NOMPOWER : 720 Watts
SELFTEST : OK
BATTDATE : 2024-03-01
LASTXFER : Low line voltage
NUMXFERS : 3
TONBATT  : 0 Seconds
CUMONBATT: 125 Seconds
SERIALNO : 3B1234X56789
END APC  : 2026-11-14 10:00:01 +0300
"""


def test_parse_nis_full():
    s = parse_nis(BACK_UPS_PRO)
    assert s.flags == frozenset({"ONLINE"})
    assert s.linev == 228.0 and s.outputv == 230.0 and s.bcharge == 100.0
    assert s.timeleft == 41.5 and s.loadpct == 12.0 and s.battv == 27.1
    assert s.nompower == 720 and s.selftest == "OK" and s.battdate == "2024-03-01"
    assert s.lastxfer == "Low line voltage" and s.numxfers == 3
    assert s.tonbatt_s == 0 and s.cumonbatt_s == 125
    assert s.model == "Back-UPS RS 1200MI" and s.serial == "3B1234X56789"
    assert not s.on_battery and not s.comm_lost


def test_parse_nis_missing_linev():
    s = parse_nis("STATUS   : ONLINE\nBCHARGE  : 90.0 Percent\n")
    assert s.linev is None and s.bcharge == 90.0


def test_parse_nis_flags():
    s = parse_nis("STATUS   : ONBATT LOWBATT\n")
    assert s.on_battery and "LOWBATT" in s.flags
    assert parse_nis("STATUS   : COMMLOST\n").comm_lost
    assert parse_nis("STATUS   : ONLINE SHUTTING DOWN\n").flags == frozenset({"ONLINE", "SHUTTING_DOWN"})


def _frame(text: str) -> bytes:
    data = text.encode()
    return struct.pack(">H", len(data)) + data


async def _nis_server(handler):
    server = await asyncio.start_server(handler, "127.0.0.1", 0)
    return server, server.sockets[0].getsockname()[1]


@pytest.mark.asyncio
async def test_fetch_nis_roundtrip():
    async def handle(reader, writer):
        length = struct.unpack(">H", await reader.readexactly(2))[0]
        assert (await reader.readexactly(length)) == b"status"
        for line in BACK_UPS_PRO.splitlines(keepends=True):
            writer.write(_frame(line))
        writer.write(struct.pack(">H", 0))
        await writer.drain()
        writer.close()

    server, port = await _nis_server(handle)
    async with server:
        s = await fetch_nis("127.0.0.1", port)
    assert s.linev == 228.0 and s.flags == frozenset({"ONLINE"})


@pytest.mark.asyncio
async def test_fetch_nis_timeout():
    async def handle(reader, writer):
        await asyncio.sleep(1)          # accepts and stays silent past the client's timeout
        writer.close()                  # (Server.wait_closed waits for open connections on Python 3.12)

    server, port = await _nis_server(handle)
    async with server:
        started = time.monotonic()
        with pytest.raises(UpsUnavailable):
            await fetch_nis("127.0.0.1", port, timeout=0.3)
        assert time.monotonic() - started < 0.8


@pytest.mark.asyncio
async def test_fetch_nis_refused():
    server, port = await _nis_server(lambda r, w: None)
    server.close()
    await server.wait_closed()
    with pytest.raises(UpsUnavailable):
        await fetch_nis("127.0.0.1", port, timeout=1.0)


def test_from_mqtt():
    s = from_mqtt({"status": ["ONBATT"], "bcharge": 80, "linev": 0, "uptime": 1000, "onbatt_since": 700,
                   "model": "Smart-UPS 750", "selftest": "OK"})
    assert s.on_battery and s.bcharge == 80.0 and s.linev == 0.0
    assert s.tonbatt_s == 300 and s.model == "Smart-UPS 750" and s.selftest == "OK"
    online = from_mqtt({"status": ["ONLINE"], "uptime": 1000})
    assert online.tonbatt_s is None and online.linev is None


def test_from_mqtt_bad_types():
    s = from_mqtt({"status": "ONBATT", "linev": "abc", "bcharge": None, "timeleft": [1], "uptime": "x",
                   "onbatt_since": 5, "model": 42})
    assert s.flags == frozenset()
    assert s.linev is None and s.bcharge is None and s.timeleft is None
    assert s.tonbatt_s is None and s.model is None
    assert from_mqtt({"status": ["COMMLOST"]}).comm_lost
