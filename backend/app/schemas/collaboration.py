import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field

CollaboratorRole = Literal["viewer", "editor"]
CollaboratorStatus = Literal["pending", "accepted", "revoked"]
NotificationCategory = Literal[
    "birthday",
    "anniversary",
    "reminder",
    "letter_unlock",
    "backup",
    "storage_warning",
    "shared_invite",
    "system",
]


class CollaboratorInviteRequest(BaseModel):
    email: EmailStr
    role: CollaboratorRole = "viewer"


class CollaboratorUpdateRequest(BaseModel):
    role: CollaboratorRole


class CollaboratorResponse(BaseModel):
    id: uuid.UUID
    album_id: uuid.UUID
    invited_email: str
    invited_display_name: str | None = None
    role: CollaboratorRole
    status: CollaboratorStatus
    invited_at: datetime
    responded_at: datetime | None = None


class ShareLinkCreateRequest(BaseModel):
    label: str | None = Field(default=None, max_length=120)
    expires_in_days: int = Field(default=14, ge=1, le=90)
    allow_download: bool = False


class ShareLinkResponse(BaseModel):
    id: uuid.UUID
    album_id: uuid.UUID
    token: str
    share_url: str
    label: str | None = None
    allow_download: bool = False
    expires_at: datetime
    revoked_at: datetime | None = None
    is_active: bool = True
    view_count: int = 0
    created_at: datetime


class AlbumSharingSettingsResponse(BaseModel):
    album_id: uuid.UUID
    album_title: str
    collaborators: list[CollaboratorResponse] = Field(default_factory=list)
    links: list[ShareLinkResponse] = Field(default_factory=list)


class SharedWithMeItem(BaseModel):
    collaborator_id: uuid.UUID
    album_id: uuid.UUID
    album_title: str
    album_category: str
    album_description: str | None = None
    cover_url: str | None = None
    media_count: int = 0
    owner_display_name: str
    role: CollaboratorRole
    status: CollaboratorStatus
    invited_at: datetime


class InvitationRespondRequest(BaseModel):
    action: Literal["accept", "decline"]


class SharedAlbumMediaItem(BaseModel):
    id: uuid.UUID
    media_type: Literal["photo", "video"]
    original_filename: str
    caption: str | None = None
    description: str | None = None
    tags: list[str] = Field(default_factory=list)
    taken_at: datetime | None = None
    location_label: str | None = None
    thumbnail_url: str | None = None
    preview_url: str | None = None
    download_url: str | None = None
    contributor_display_name: str
    can_remove: bool = False


class SharedAlbumDetailResponse(BaseModel):
    album_id: uuid.UUID
    title: str
    description: str | None = None
    category: str
    event_date: date | None = None
    location_label: str | None = None
    tags: list[str] = Field(default_factory=list)
    owner_display_name: str
    my_role: CollaboratorRole
    media_count: int = 0
    media: list[SharedAlbumMediaItem] = Field(default_factory=list)


class SharedAlbumAddMediaRequest(BaseModel):
    media_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)


class PublicSharedAlbumResponse(BaseModel):
    title: str
    description: str | None = None
    category: str
    event_date: date | None = None
    location_label: str | None = None
    owner_display_name: str
    allow_download: bool = False
    expires_at: datetime
    media_count: int = 0
    media: list[SharedAlbumMediaItem] = Field(default_factory=list)


class NotificationResponse(BaseModel):
    id: uuid.UUID
    category: NotificationCategory
    title: str
    message: str
    action_url: str | None = None
    is_read: bool = False
    read_at: datetime | None = None
    created_at: datetime


class NotificationListResponse(BaseModel):
    items: list[NotificationResponse] = Field(default_factory=list)
    unread_count: int = 0
    total: int = 0
