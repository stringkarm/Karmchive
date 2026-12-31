import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

BACKUP_EXPORT_TYPES: tuple[str, ...] = (
    "full_archive",
    "album",
    "journals",
    "calendar",
    "documents",
    "metadata",
)

BACKUP_JOB_STATUSES: tuple[str, ...] = (
    "pending",
    "processing",
    "completed",
    "failed",
)


class BackupJob(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "backup_jobs"
    __table_args__ = (
        CheckConstraint(
            "export_type IN ('full_archive', 'album', 'journals', 'calendar', 'documents', 'metadata')",
            name="ck_backup_jobs_export_type",
        ),
        CheckConstraint(
            "status IN ('pending', 'processing', 'completed', 'failed')",
            name="ck_backup_jobs_status",
        ),
        CheckConstraint("file_size_bytes >= 0", name="ck_backup_jobs_size_nonneg"),
        Index("ix_backup_jobs_user_created", "user_id", "created_at"),
        Index("ix_backup_jobs_user_status", "user_id", "status"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    export_type: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    options_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)

    storage_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mime_type: Mapped[str | None] = mapped_column(String(128), nullable=True)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    item_counts_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    sha256_checksum: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)

    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
