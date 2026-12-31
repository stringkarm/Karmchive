import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.security import utcnow
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

DEFAULT_ALBUM_CATEGORIES: list[str] = [
    "Personal",
    "Family",
    "Friends",
    "Travel",
    "School",
    "Work",
    "Birthdays",
    "Anniversaries",
    "Celebrations",
    "Special occasions",
]


class MediaItem(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "media_items"
    __table_args__ = (
        CheckConstraint("media_type IN ('photo', 'video')", name="ck_media_items_type"),
        CheckConstraint("file_size_bytes >= 0", name="ck_media_items_size_nonneg"),
        CheckConstraint("thumbnail_size_bytes >= 0", name="ck_media_items_thumb_size_nonneg"),
        Index("ix_media_items_user_deleted", "user_id", "deleted_at"),
        Index("ix_media_items_user_taken", "user_id", "taken_at"),
        Index("ix_media_items_user_type", "user_id", "media_type"),
        Index("ix_media_items_user_favorite", "user_id", "is_favorite"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    media_type: Mapped[str] = mapped_column(String(16), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False)

    file_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    thumbnail_size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)

    storage_key: Mapped[str] = mapped_column(String(512), unique=True, nullable=False)
    thumbnail_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    preview_key: Mapped[str | None] = mapped_column(String(512), nullable=True)

    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)

    caption: Mapped[str | None] = mapped_column(String(300), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    taken_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    location_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    album_links: Mapped[list["AlbumMedia"]] = relationship(
        back_populates="media",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class Album(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "albums"
    __table_args__ = (
        Index("ix_albums_user_deleted", "user_id", "deleted_at"),
        Index("ix_albums_user_category", "user_id", "category"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    category: Mapped[str] = mapped_column(String(64), default="Personal", nullable=False)
    cover_media_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("media_items.id", ondelete="SET NULL"),
        nullable=True,
    )
    event_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    location_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    media_links: Mapped[list["AlbumMedia"]] = relationship(
        back_populates="album",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="AlbumMedia.position.asc()",
    )


class AlbumMedia(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "album_media"
    __table_args__ = (
        UniqueConstraint("album_id", "media_id", name="uq_album_media_pair"),
        Index("ix_album_media_album_pos", "album_id", "position"),
    )

    album_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("albums.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    media_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("media_items.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    album: Mapped[Album] = relationship(back_populates="media_links")
    media: Mapped[MediaItem] = relationship(back_populates="album_links")
