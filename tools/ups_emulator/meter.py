"""The mains meter in the house panel (ESP32 + PZEM-004T, docs/boiler-room/07-wiring.md § 7.7): its heartbeat.

Scenarios (the same JSON file as the UPSes): normal · low_voltage (195 V) · high_voltage (262 V) ·
no_pzem (the board is there, the PZEM doesn't answer) · offline (the board is silent: no mains, it has no backup).
"""

import math
from datetime import UTC, datetime

from .scenarios import Fleet

SCENARIOS = ("normal", "low_voltage", "high_voltage", "no_pzem", "offline")
VOLTAGE = {"low_voltage": 195.0, "high_voltage": 262.0}
PF = 0.96
DAY_S = 86400
BASE_W, SWING_W = 900.0, 500.0                     # more in the evening, less at night
INSTALLED = datetime(2026, 12, 1, tzinfo=UTC)      # the counter started from zero here


def watts(now: datetime) -> float:
    """Daily load curve, the peak at 18:00 UTC."""
    return BASE_W + SWING_W * math.cos(2 * math.pi * (now.timestamp() / DAY_S - 0.75))


def kwh(now: datetime) -> float:
    """The exact integral of `watts` since INSTALLED: the counter keeps its value over a restart of the emulator."""
    def part(t: float) -> float:
        return BASE_W * t + SWING_W * DAY_S / (2 * math.pi) * math.sin(2 * math.pi * (t / DAY_S - 0.75))
    return (part(now.timestamp()) - part(INSTALLED.timestamp())) / 3.6e6


class Meter:
    def __init__(self, name: str, fleet: Fleet, booted: datetime) -> None:
        self.name, self.fleet, self.booted = name, fleet, booted

    def restart(self, now: datetime) -> None:
        self.booted = now

    def heartbeat(self, now: datetime) -> dict | None:
        """None — the board is silent."""
        scenario = self.fleet.scenario(self.name, SCENARIOS)
        if scenario == "offline":
            return None
        uptime = {"uptime": int((now - self.booted).total_seconds())}
        if scenario == "no_pzem":
            return uptime
        v = VOLTAGE.get(scenario, 230.0) + 2.0 * math.sin(now.timestamp() / 97)
        w = watts(now)
        return {"mains_v": round(v, 1), "mains_hz": 50.0, "mains_a": round(w / v / PF, 3), "mains_w": round(w, 1),
                "mains_kwh": round(kwh(now), 3), "mains_pf": PF, **uptime}
