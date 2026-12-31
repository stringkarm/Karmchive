import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    String,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.security import utcnow
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin


class RecapSnapshot(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "recap_snapshots"
    __table_args__ = (
        CheckConstraint(
            "period_type IN ('monthly', 'yearly', 'custom')",
            name="ck_recap_snapshots_period_type",
        ),
        Index("ix_recap_snapshots_user_period", "user_id", "period_type", "start_date", "end_date"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    period_type: Mapped[str] = mapped_column(String(16), nullable=False)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    payload_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)

    share_token: Mapped[str | None] = mapped_column(
        String(96),
        unique=True,
        index=True,
        nullable=True,
    )
    share_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
