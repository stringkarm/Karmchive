import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.security import utcnow
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

COLLABORATOR_ROLES: tuple[str, ...] = ("viewer", "editor")
COLLABORATOR_STATUSES: tuple[str, ...] = ("pending", "accepted", "revoked")
NOTIFICATION_CATEGORIES: tuple[str, ...] = (
    "birthday",
    "anniversary",
    "reminder",
    "letter_unlock",
    "backup",
    "storage_warning",
    "shared_invite",
    "system",
)


class AlbumCollaborator(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "album_collaborators"
    __table_args__ = (
        CheckConstraint("role IN ('viewer', 'editor')", name="ck_album_collab_role"),
        CheckConstraint("status IN ('pending', 'accepted', 'revoked')", name="ck_album_collab_status"),
        UniqueConstraint("album_id", "invited_email", name="uq_album_collab_album_email"),
        Index("ix_album_collab_user_status", "invited_user_id", "status"),
        Index("ix_album_collab_album_status", "album_id", "status"),
    )

    album_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("albums.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    owner_user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    invited_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    invited_email: Mapped[str] = mapped_column(String(320), index=True, nullable=False)
    role: Mapped[str] = mapped_column(String(16), default="viewer", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    invited_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AlbumShareLink(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "album_share_links"
    __table_args__ = (
        CheckConstraint("view_count >= 0", name="ck_album_share_links_views_nonneg"),
    )

    album_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("albums.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    owner_user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    token: Mapped[str] = mapped_column(String(96), unique=True, index=True, nullable=False)
    label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    allow_download: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    view_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class Notification(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint(
            "category IN ('birthday', 'anniversary', 'reminder', 'letter_unlock', 'backup', 'storage_warning', 'shared_invite', 'system')",
            name="ck_notifications_category",
        ),
        UniqueConstraint("user_id", "dedupe_key", name="uq_notifications_user_dedupe"),
        Index("ix_notifications_user_read_created", "user_id", "is_read", "created_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    action_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    dedupe_key: Mapped[str | None] = mapped_column(String(160), nullable=True)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
