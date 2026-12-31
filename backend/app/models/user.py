import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.config import get_settings
from app.core.database import Base
from app.core.security import utcnow
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin


DEFAULT_DASHBOARD_WIDGETS: list[dict[str, Any]] = [
    {"id": "stats", "label": "Memory Statistics", "visible": True, "order": 0},
    {"id": "spotlight", "label": "Memory of the Day & On This Day", "visible": True, "order": 1},
    {"id": "calendar", "label": "Calendar Preview", "visible": True, "order": 2},
    {"id": "recent_media", "label": "Recent Photos & Videos", "visible": True, "order": 3},
    {"id": "journal_events", "label": "Recent Journal & Upcoming Events", "visible": True, "order": 4},
    {"id": "albums_places", "label": "Recent Albums & Saved Places", "visible": True, "order": 5},
    {"id": "activity", "label": "Recent Activity", "visible": True, "order": 6},
    {"id": "storage", "label": "Storage Usage", "visible": True, "order": 7},
]

DEFAULT_NOTIFICATION_PREFERENCES: dict[str, bool] = {
    "birthdays": True,
    "anniversaries": True,
    "reminders": True,
    "letter_unlocks": True,
    "backups": True,
    "storage_warnings": True,
    "shared_invites": True,
}


def _default_widgets_copy() -> list[dict[str, Any]]:
    return [dict(item) for item in DEFAULT_DASHBOARD_WIDGETS]


def _default_notifications_copy() -> dict[str, bool]:
    return dict(DEFAULT_NOTIFICATION_PREFERENCES)


class User(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'admin')", name="ck_users_role"),
        CheckConstraint("storage_used_bytes >= 0", name="ck_users_storage_used_nonneg"),
        CheckConstraint("storage_quota_bytes > 0", name="ck_users_storage_quota_pos"),
    )

    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(512), nullable=False)
    role: Mapped[str] = mapped_column(String(20), default="user", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    email_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    totp_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    totp_secret_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    totp_pending_secret_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    recovery_codes_hashes: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)

    storage_quota_bytes: Mapped[int] = mapped_column(
        BigInteger,
        default=lambda: get_settings().DEFAULT_STORAGE_QUOTA_BYTES,
        nullable=False,
    )
    storage_used_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)

    profile: Mapped["UserProfile"] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    preferences: Mapped["UserPreferences"] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    sessions: Mapped[list["UserSession"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    auth_tokens: Mapped[list["AuthToken"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    activity_logs: Mapped[list["ActivityLog"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class UserProfile(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "user_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    bio: Mapped[str | None] = mapped_column(Text, nullable=True)
    birthday: Mapped[date | None] = mapped_column(Date, nullable=True)
    location_label: Mapped[str | None] = mapped_column(String(160), nullable=True)

    avatar_storage_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    avatar_thumb_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    avatar_size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)

    user: Mapped[User] = relationship(back_populates="profile")


class UserPreferences(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "user_preferences"
    __table_args__ = (
        CheckConstraint("theme IN ('light', 'dark', 'system')", name="ck_prefs_theme"),
        CheckConstraint(
            "accent_color IN ('walnut', 'terracotta', 'sage', 'slate')",
            name="ck_prefs_accent",
        ),
        CheckConstraint(
            "layout_density IN ('comfortable', 'compact')",
            name="ck_prefs_density",
        ),
        CheckConstraint("time_format IN ('12h', '24h')", name="ck_prefs_time_format"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    theme: Mapped[str] = mapped_column(String(16), default="system", nullable=False)
    accent_color: Mapped[str] = mapped_column(String(24), default="walnut", nullable=False)
    layout_density: Mapped[str] = mapped_column(String(20), default="comfortable", nullable=False)
    language: Mapped[str] = mapped_column(String(16), default="en", nullable=False)
    date_format: Mapped[str] = mapped_column(String(32), default="MMMM d, yyyy", nullable=False)
    time_format: Mapped[str] = mapped_column(String(8), default="12h", nullable=False)
    timezone: Mapped[str] = mapped_column(
        String(64),
        default=lambda: get_settings().DEFAULT_TIMEZONE,
        nullable=False,
    )
    archive_default_private: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    location_tracking_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    dashboard_widgets: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        default=_default_widgets_copy,
        nullable=False,
    )
    notification_preferences: Mapped[dict[str, bool]] = mapped_column(
        JSON,
        default=_default_notifications_copy,
        nullable=False,
    )

    user: Mapped[User] = relationship(back_populates="preferences")


class UserSession(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "user_sessions"
    __table_args__ = (
        Index("ix_user_sessions_user_revoked", "user_id", "revoked_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    refresh_token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    device_name: Mapped[str] = mapped_column(String(160), nullable=False)
    device_type: Mapped[str] = mapped_column(String(24), default="desktop", nullable=False)
    browser: Mapped[str] = mapped_column(String(80), nullable=False)
    os: Mapped[str] = mapped_column(String(80), nullable=False)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(512), nullable=True)
    last_active_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped[User] = relationship(back_populates="sessions")


class AuthToken(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "auth_tokens"
    __table_args__ = (
        CheckConstraint(
            "token_type IN ('email_verification', 'password_reset')",
            name="ck_auth_tokens_type",
        ),
        Index("ix_auth_tokens_user_type", "user_id", "token_type"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    token_type: Mapped[str] = mapped_column(String(32), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped[User] = relationship(back_populates="auth_tokens")


class ActivityLog(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "activity_logs"
    __table_args__ = (
        Index("ix_activity_logs_user_created", "user_id", "created_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    action: Mapped[str] = mapped_column(String(80), nullable=False)
    entity_type: Mapped[str | None] = mapped_column(String(48), nullable=True)
    entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    summary: Mapped[str] = mapped_column(String(280), nullable=False)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    user: Mapped[User] = relationship(back_populates="activity_logs")
