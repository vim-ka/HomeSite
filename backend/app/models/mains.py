"""Mains meter (ESP32 + PZEM-004T in the house panel): the reading history."""

from datetime import datetime

from sqlalchemy import DateTime, Float, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class MainsReading(Base):
    """One reading a minute per meter board (its MQTT name); what the PZEM didn't report is NULL."""

    __tablename__ = "mains_reading"
    __table_args__ = (Index("ix_mains_reading_device_ts", "device", "ts"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    device: Mapped[str] = mapped_column(String(100), nullable=False)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    v: Mapped[float | None] = mapped_column(Float, nullable=True)
    hz: Mapped[float | None] = mapped_column(Float, nullable=True)
    a: Mapped[float | None] = mapped_column(Float, nullable=True)
    w: Mapped[float | None] = mapped_column(Float, nullable=True)
    kwh: Mapped[float | None] = mapped_column(Float, nullable=True)
    pf: Mapped[float | None] = mapped_column(Float, nullable=True)
