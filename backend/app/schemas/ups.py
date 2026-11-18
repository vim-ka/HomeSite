"""UPS settings API schemas."""

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.services.ups_catalog import MODELS


class UpsModelResponse(BaseModel):
    key: str
    title: str
    va: int | None
    watts: int | None
    battery: str | None
    shape: str


class UpsRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    model: str
    watts: int | None = None
    powers: str = Field(default="", max_length=200)
    source: Literal["apcupsd", "mqtt"]
    host: str | None = Field(default=None, max_length=128)
    port: int = Field(default=3551, ge=1, le=65535)
    device: str | None = Field(default=None, max_length=64, pattern=r"^[a-z0-9_]+$")
    enabled: bool = True
    boiler_room: bool = False

    @model_validator(mode="after")
    def _check(self) -> "UpsRequest":
        if self.model not in MODELS:
            raise ValueError("неизвестная модель ИБП")
        if self.model == "other":
            if self.watts is None or not 50 <= self.watts <= 10000:
                raise ValueError("для «Другой» модели нужна мощность 50–10000 Вт")
        else:
            self.watts = None
        if self.source == "apcupsd":
            if not (self.host or "").strip():
                raise ValueError("для apcupsd нужен адрес")
            self.host = self.host.strip()
            self.device = None
        else:
            if not self.device:
                raise ValueError("для ESP32 по MQTT нужно имя устройства")
            self.host = None
        return self


class UpsResponse(BaseModel):
    id: int
    name: str
    model: str
    watts: int | None
    powers: str
    source: str
    host: str | None
    port: int
    device: str | None
    enabled: bool
    boiler_room: bool

    model_config = {"from_attributes": True}


class UpsCheckRequest(BaseModel):
    source: Literal["apcupsd", "mqtt"]
    host: str | None = Field(default=None, max_length=128)
    port: int = Field(default=3551, ge=1, le=65535)
    device: str | None = Field(default=None, max_length=64)
