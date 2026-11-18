"""UPS monitoring: the UPSes configured in Settings and their reading history."""

from datetime import UTC, datetime

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class Ups(Base):
    """One UPS: catalog model, what it powers and where its data comes from (apcupsd NIS or an ESP32 over MQTT)."""

    __tablename__ = "ups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(16), nullable=False)          # key of ups_catalog.MODELS
    watts: Mapped[int | None] = mapped_column(Integer, nullable=True)       # only for model "other"
    powers: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    source: Mapped[str] = mapped_column(String(8), nullable=False)          # "apcupsd" | "mqtt"
    host: Mapped[str | None] = mapped_column(String(128), nullable=True)
    port: Mapped[int] = mapped_column(Integer, default=3551, nullable=False)
    device: Mapped[str | None] = mapped_column(String(64), nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    boiler_room: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(UTC),
                                                 nullable=False)


class UpsReading(Base):
    """One answered poll of a UPS; fields the UPS didn't report are NULL (a gap on the charts)."""

    __tablename__ = "ups_reading"
    __table_args__ = (Index("ix_ups_reading_ups_ts", "ups_id", "ts"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ups_id: Mapped[int] = mapped_column(ForeignKey("ups.id", ondelete="CASCADE"), nullable=False)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    linev: Mapped[float | None] = mapped_column(Float, nullable=True)
    bcharge: Mapped[float | None] = mapped_column(Float, nullable=True)
    loadpct: Mapped[float | None] = mapped_column(Float, nullable=True)
    timeleft: Mapped[float | None] = mapped_column(Float, nullable=True)
    battv: Mapped[float | None] = mapped_column(Float, nullable=True)
    on_battery: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
