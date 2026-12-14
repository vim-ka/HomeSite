"""An esp32-ups board: its report (contract of backend ups_client.from_mqtt) and the «mode changed» trigger."""

from datetime import datetime

from .scenarios import Fleet

FIELDS = ("linev", "outputv", "bcharge", "timeleft", "loadpct", "battv", "selftest", "battdate", "model")


class Board:
    def __init__(self, name: str, fleet: Fleet, booted: datetime) -> None:
        self.name = name
        self.fleet = fleet
        self.booted = booted
        self._mode: tuple[bool, bool] | None = None
        self._onbatt_since: int | None = None

    def restart(self, now: datetime) -> None:
        """`restart` from the site: the board boots anew, the UPS itself carries on."""
        self.booted, self._mode, self._onbatt_since = now, None, None

    def _uptime(self, now: datetime) -> int:
        return int((now - self.booted).total_seconds())

    def _track(self, now: datetime) -> tuple[dict, bool]:
        st = self.fleet.state(self.name, now)
        flags = st["flags"]
        mode = ("ONBATT" in flags, "LOWBATT" in flags)
        changed = self._mode is not None and mode != self._mode
        if mode[0] and self._onbatt_since is None:
            self._onbatt_since = self._uptime(now)
        if not mode[0]:
            self._onbatt_since = None
        self._mode = mode
        return st, changed

    def mode_changed(self, now: datetime) -> bool:
        """Mains ↔ battery or LOWBATT appeared since the last look — the board publishes at once."""
        return self._track(now)[1]

    def report(self, now: datetime) -> dict:
        st, _ = self._track(now)
        uptime = self._uptime(now)
        if "COMMLOST" in st["flags"]:
            return {"status": ["COMMLOST"], "uptime": uptime}
        rep = {"status": list(st["flags"]), **{k: st[k] for k in FIELDS if st.get(k) is not None}, "uptime": uptime}
        if self._onbatt_since is not None:
            rep["onbatt_since"] = self._onbatt_since
        return rep
