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
