"""UPS behaviour per scenario. The scenario of each UPS is read from a JSON file ({"name": "outage"}) on every
answer, so editing the file switches it without a restart. Unknown name / missing entry → "normal".

normal · outage (on battery, charge −1 %/min from the switch, LOWBATT under 10 %) · low_voltage (190 V) ·
replace_battery · no_linev (an ES that doesn't report LINEV) · comm_lost (apcupsd / the board lost the UPS).
"""

import json
from datetime import datetime
from pathlib import Path

SCENARIOS = ("normal", "outage", "low_voltage", "replace_battery", "no_linev", "comm_lost")
MODELS = {"serverny": "Back-UPS RS 1200MI", "es550": "Back-UPS ES 550G", "ups_kotelnaya": "Smart-UPS 750"}
MINUTES_PER_PCT = 0.45      # runtime left per % of charge


class Fleet:
    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self._outage_since: dict[str, datetime] = {}

    def scenario(self, name: str, allowed: tuple[str, ...] = SCENARIOS) -> str:
        try:
            value = json.loads(self.path.read_text()).get(name, "normal")
        except (OSError, ValueError, AttributeError):
            return "normal"
        return value if value in allowed else "normal"

    def state(self, name: str, now: datetime) -> dict:
        sc = self.scenario(name)
        if sc != "outage":
            self._outage_since.pop(name, None)
        if sc == "comm_lost":
            return {"flags": ["COMMLOST"]}
        st = {"flags": ["ONLINE"], "linev": 228.0, "outputv": 230.0, "bcharge": 100.0, "timeleft": 45.0,
              "loadpct": 18.0, "battv": 27.2, "selftest": "OK", "battdate": "2024-03-01",
              "model": MODELS.get(name, "Back-UPS")}
        if sc == "outage":
            since = self._outage_since.setdefault(name, now)
            charge = max(0.0, 100.0 - (now - since).total_seconds() // 60)
            st.update(flags=["ONBATT"] + (["LOWBATT"] if charge < 10 else []), linev=0.0,
                      bcharge=charge, timeleft=round(charge * MINUTES_PER_PCT, 1), battv=24.0)
        elif sc == "low_voltage":
            st["linev"] = 190.0
        elif sc == "replace_battery":
            st["flags"] = ["ONLINE", "REPLACEBATT"]
        elif sc == "no_linev":
            st["linev"] = None
            st["outputv"] = None
        return st
