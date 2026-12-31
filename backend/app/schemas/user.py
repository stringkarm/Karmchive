from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    display_name: str
    bio: str | None = None
    birthday: date | None = None
    location_label: str | None = None
    has_avatar: bool = False
    avatar_url: str | None = None


class DashboardWidgetConfig(BaseModel):
    id: str = Field(..., min_length=1, max_length=48)
    label: str = Field(..., min_length=1, max_length=80)
    visible: bool = True
    order: int = Field(..., ge=0, le=50)


class UserPreferencesResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    theme: Literal["light", "dark", "system"]
    accent_color: Literal["walnut", "terracotta", "sage", "slate"]
    layout_density: Literal["comfortable", "compact"]
    language: str
    date_format: str
    time_format: Literal["12h", "24h"]
    timezone: str
    archive_default_private: bool
    location_tracking_enabled: bool
    dashboard_widgets: list[DashboardWidgetConfig]
    notification_preferences: dict[str, bool]


class StorageSummary(BaseModel):
    used_bytes: int
    quota_bytes: int
    used_percentage: float


class UserResponse(BaseModel):
    id: UUID
    email: EmailStr
    role: Literal["user", "admin"]
    is_active: bool
    email_verified: bool
    email_verified_at: datetime | None = None
    totp_enabled: bool
    storage: StorageSummary
    profile: UserProfileResponse
    preferences: UserPreferencesResponse
    created_at: datetime


class UpdateProfileRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    bio: str | None = Field(default=None, max_length=1000)
    birthday: date | None = None
    location_label: str | None = Field(default=None, max_length=160)


class UpdatePreferencesRequest(BaseModel):
    theme: Literal["light", "dark", "system"] | None = None
    accent_color: Literal["walnut", "terracotta", "sage", "slate"] | None = None
    layout_density: Literal["comfortable", "compact"] | None = None
    language: str | None = Field(default=None, min_length=2, max_length=16)
    date_format: str | None = Field(default=None, min_length=4, max_length=32)
    time_format: Literal["12h", "24h"] | None = None
    timezone: str | None = Field(default=None, min_length=2, max_length=64)
    archive_default_private: bool | None = None
    location_tracking_enabled: bool | None = None
    notification_preferences: dict[str, bool] | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=8, max_length=128)
    revoke_other_sessions: bool = True


class DeleteAccountRequest(BaseModel):
    password: str = Field(..., min_length=1)
    confirmation: Literal["DELETE"]


class ActivityLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    action: str
    entity_type: str | None = None
    entity_id: str | None = None
    summary: str
    metadata_json: dict[str, Any] = Field(default_factory=dict)
    ip_address: str | None = None
    created_at: datetime
