"""UPS emulator. Run: cd tools && python3 -m pytest ups_emulator"""

import asyncio
import json
import struct
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from app.services.ups_client import fetch_nis, from_mqtt, parse_nis  # noqa: E402

from ups_emulator.__main__ import handle_command  # noqa: E402
from ups_emulator.mqtt_board import Board  # noqa: E402
from ups_emulator.nis import nis_text, serve_nis  # noqa: E402
from ups_emulator.scenarios import Fleet  # noqa: E402

T0 = datetime(2026, 11, 14, 10, 0, tzinfo=UTC)


def fleet(tmp_path, scenarios: dict) -> Fleet:
    f = tmp_path / "ups_scenarios.json"
    f.write_text(json.dumps(scenarios))
    return Fleet(f)


def test_nis_answer_parses_with_the_backend(tmp_path):
    st = parse_nis(nis_text(fleet(tmp_path, {"serverny": "normal"}).state("serverny", T0), "serverny"))
    assert st.flags == frozenset({"ONLINE"}) and st.linev == 228.0 and st.bcharge == 100.0
    assert st.model and st.timeleft and st.loadpct is not None and st.selftest == "OK"


def test_outage_drains_the_battery_over_time(tmp_path):
    f = fleet(tmp_path, {"serverny": "outage"})
    first = f.state("serverny", T0)
    later = f.state("serverny", T0 + timedelta(minutes=20))
    assert "ONBATT" in first["flags"] and later["bcharge"] == first["bcharge"] - 20
    assert later["timeleft"] < first["timeleft"]
    low = f.state("serverny", T0 + timedelta(minutes=95))
    assert "LOWBATT" in low["flags"] and low["bcharge"] < 10


def test_scenario_file_change_changes_the_answer(tmp_path):
    f = fleet(tmp_path, {"serverny": "normal"})
    assert f.state("serverny", T0)["linev"] == 228.0
    f.path.write_text(json.dumps({"serverny": "low_voltage"}))
    assert f.state("serverny", T0)["linev"] == 190.0
    f.path.write_text(json.dumps({"serverny": "no_linev"}))
    assert "LINEV" not in nis_text(f.state("serverny", T0), "serverny")
    f.path.write_text(json.dumps({"serverny": "replace_battery"}))
    assert "REPLACEBATT" in f.state("serverny", T0)["flags"]
    f.path.write_text(json.dumps({"serverny": "comm_lost"}))
    assert parse_nis(nis_text(f.state("serverny", T0), "serverny")).comm_lost
    assert f.state("nobody", T0)["flags"] == ["ONLINE"]           # unknown name / missing entry → normal


def test_mqtt_report_follows_the_from_mqtt_contract(tmp_path):
    f = fleet(tmp_path, {"ups_kotelnaya": "normal"})
    board = Board("ups_kotelnaya", f, booted=T0)
    rep = board.report(T0 + timedelta(seconds=100))
    st = from_mqtt(rep)
    assert st.linev == 228.0 and not st.on_battery and rep["uptime"] == 100 and "onbatt_since" not in rep
    f.path.write_text(json.dumps({"ups_kotelnaya": "outage"}))
    assert board.mode_changed(T0 + timedelta(seconds=160))
    rep = board.report(T0 + timedelta(seconds=220))
    st = from_mqtt(rep)
    assert st.on_battery and rep["onbatt_since"] == 160 and st.tonbatt_s == 60
    f.path.write_text(json.dumps({"ups_kotelnaya": "comm_lost"}))
    assert board.report(T0 + timedelta(seconds=300)) == {"status": ["COMMLOST"], "uptime": 300}


@pytest.mark.asyncio
async def test_nis_server_answers_fetch_nis(tmp_path):
    f = fleet(tmp_path, {"serverny": "normal"})
    server = await serve_nis("127.0.0.1", 0, "serverny", f)
    port = server.sockets[0].getsockname()[1]
    async with server:
        st = await fetch_nis("127.0.0.1", port, timeout=2.0)
    assert st.linev == 228.0


def test_mains_meter_heartbeat(tmp_path):
    from ups_emulator.meter import Meter

    def beat(scenario, at=T0 + timedelta(days=30)):
        return Meter("panel_meter", fleet(tmp_path, {"panel_meter": scenario}), T0).heartbeat(at)
    ok = beat("normal")
    assert set(ok) == {"mains_v", "mains_hz", "mains_a", "mains_w", "mains_kwh", "mains_pf", "uptime"}
    assert 207 < ok["mains_v"] < 253 and beat("low_voltage")["mains_v"] < 207 and beat("high_voltage")["mains_v"] > 253
    used = beat("normal", T0 + timedelta(days=31))["mains_kwh"] - ok["mains_kwh"]
    assert abs(used - 21.6) < 0.01                       # 900 W on average over a day
    assert beat("no_pzem") == {"uptime": 30 * 86400} and beat("offline") is None


def test_restart_command_reboots_the_board_and_is_acknowledged(tmp_path):
    b = Board("ups_kotelnaya", fleet(tmp_path, {}), booted=T0)
    now = T0 + timedelta(hours=1)
    assert b.report(now)["uptime"] == 3600
    answer = handle_command([b], "p/ups_kotelnaya/cmd", b'{"restart": "1", "x": "1"}', "p/", now)
    assert answer == ("p/ups_kotelnaya/ack", {"restart": "ok", "x": "unknown_key"})
    assert b.report(now)["uptime"] == 0
    assert handle_command([b], "p/other/cmd", b'{"restart": "1"}', "p/", now) is None
