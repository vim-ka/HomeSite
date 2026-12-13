"""Catalog of UPS models: power, replacement battery and the case shape for the picture on the site."""

from dataclasses import dataclass
from typing import Literal

from app.models.ups import Ups


@dataclass(frozen=True)
class UpsModel:
    key: str
    title: str
    va: int | None
    watts: int | None
    battery: str | None
    shape: Literal["tower", "tower_small"]


MODELS: dict[str, UpsModel] = {m.key: m for m in (
    UpsModel("br1200g", "Back-UPS Pro 1200", 1200, 720, "APCRBC124", "tower"),
    UpsModel("be550g", "Back-UPS ES 550", 550, 330, "APCRBC110", "tower_small"),
    UpsModel("sua750i", "Smart-UPS 750", 750, 500, "RBC48", "tower"),
    UpsModel("other", "Другая", None, None, None, "tower"),
)}


def effective_watts(ups: Ups) -> int | None:
    """Rated watts: from the catalog, or the owner's figure for a model outside it."""
    if ups.model == "other":
        return ups.watts
    model = MODELS.get(ups.model)
    return model.watts if model else None


STATUS_FIELDS = ("flags", "linev", "outputv", "bcharge", "timeleft", "loadpct", "battv", "selftest", "battdate",
                 "lastxfer", "numxfers", "tonbatt_s", "cumonbatt_s")


def live_view(live: dict) -> dict:
    """A UpsMonitor live entry (HealthState.ups) as the site gets it: catalog title, battery part, load in watts."""
    model = MODELS.get(live.get("model", ""))
    st = live.get("status")
    status = None
    if isinstance(st, dict):
        status = {k: st.get(k) for k in STATUS_FIELDS}
        watts, pct = live.get("watts"), st.get("loadpct")
        status["load_watts"] = round(pct * watts / 100, 1) if watts and pct is not None else None
    return {
        "id": live["id"], "name": live["name"], "model": live.get("model"),
        "model_title": model.title if model else live.get("model"), "battery": model.battery if model else None,
        "watts": live.get("watts"), "powers": live.get("powers", ""), "source": live.get("source"),
        "boiler_room": bool(live.get("boiler_room")),
        "online": bool(live.get("online")) and status is not None,   # never answered yet = no link
        "last_ok": live.get("last_ok"), "status": status,
    }


def scheme_power(lives: list[dict]) -> dict | None:
    """The boiler-room UPS for the scheme's top strip; None when no UPS is marked as such."""
    for live in lives:
        if live.get("boiler_room"):
            st = live.get("status") if isinstance(live.get("status"), dict) else {}
            return {"name": live["name"], "online": bool(live.get("online")),
                    "on_battery": "ONBATT" in (st.get("flags") or []),
                    "linev": st.get("linev"), "bcharge": st.get("bcharge"), "timeleft": st.get("timeleft")}
    return None
