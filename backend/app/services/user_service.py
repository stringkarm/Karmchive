from typing import Any

from sqlalchemy.orm import Session

from app.models.user import ActivityLog, User
from app.schemas.user import (
    DashboardWidgetConfig,
    StorageSummary,
    UserPreferencesResponse,
    UserProfileResponse,
    UserResponse,
)


def log_activity(
    db: Session,
    *,
    user_id: Any,
    action: str,
    summary: str,
    entity_type: str | None = None,
    entity_id: str | None = None,
    metadata: dict[str, Any] | None = None,
    ip_address: str | None = None,
) -> ActivityLog:
    """Create a user-scoped ActivityLog entry (never pass secrets in metadata)."""
    entry = ActivityLog(
        user_id=user_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary,
        metadata_json=metadata or {},
        ip_address=ip_address,
    )
    db.add(entry)
    return entry


def build_storage_summary(user: User) -> StorageSummary:
    used = max(0, int(user.storage_used_bytes))
    quota = max(1, int(user.storage_quota_bytes))
    pct = round(min(100.0, (used / quota) * 100.0), 2)
    return StorageSummary(used_bytes=used, quota_bytes=quota, used_percentage=pct)


def serialize_user(user: User) -> UserResponse:
    profile = user.profile
    prefs = user.preferences
    has_avatar = bool(profile and (profile.avatar_thumb_key or profile.avatar_storage_key))
    widgets = [
        DashboardWidgetConfig(**w)
        for w in sorted(prefs.dashboard_widgets, key=lambda item: item.get("order", 0))
    ]
    return UserResponse(
        id=user.id,
        email=user.email,
        role=user.role,  # type: ignore[arg-type]
        is_active=user.is_active,
        email_verified=user.email_verified,
        email_verified_at=user.email_verified_at,
        totp_enabled=user.totp_enabled,
        storage=build_storage_summary(user),
        profile=UserProfileResponse(
            display_name=profile.display_name,
            bio=profile.bio,
            birthday=profile.birthday,
            location_label=profile.location_label,
            has_avatar=has_avatar,
            avatar_url="/api/v1/users/me/avatar" if has_avatar else None,
        ),
        preferences=UserPreferencesResponse(
            theme=prefs.theme,  # type: ignore[arg-type]
            accent_color=prefs.accent_color,  # type: ignore[arg-type]
            layout_density=prefs.layout_density,  # type: ignore[arg-type]
            language=prefs.language,
            date_format=prefs.date_format,
            time_format=prefs.time_format,  # type: ignore[arg-type]
            timezone=prefs.timezone,
            archive_default_private=prefs.archive_default_private,
            location_tracking_enabled=prefs.location_tracking_enabled,
            dashboard_widgets=widgets,
            notification_preferences=dict(prefs.notification_preferences or {}),
        ),
        created_at=user.created_at,
    )
