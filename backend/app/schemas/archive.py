from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class MediaItemResponse(BaseModel):
    id: UUID
    media_type: Literal["photo", "video"]
    original_filename: str
    mime_type: str
    file_size_bytes: int
    thumbnail_size_bytes: int
    width: int | None = None
    height: int | None = None
    duration_seconds: float | None = None
    caption: str | None = None
    description: str | None = None
    tags: list[str] = Field(default_factory=list)
    taken_at: datetime | None = None
    location_label: str | None = None
    is_favorite: bool = False
    album_ids: list[UUID] = Field(default_factory=list)
    thumbnail_url: str | None = None
    preview_url: str | None = None
    original_url: str
    download_url: str
    created_at: datetime
    updated_at: datetime


class MediaListResponse(BaseModel):
    items: list[MediaItemResponse]
    total: int
    available_tags: list[str] = Field(default_factory=list)


class UpdateMediaRequest(BaseModel):
    caption: str | None = Field(default=None, max_length=300)
    description: str | None = Field(default=None, max_length=4000)
    tags: list[str] | None = None
    taken_at: datetime | None = None
    location_label: str | None = Field(default=None, max_length=200)
    is_favorite: bool | None = None


class BulkMediaIdsRequest(BaseModel):
    media_ids: list[UUID] = Field(..., min_length=1, max_length=200)
    permanent: bool = False


class BulkFavoriteRequest(BaseModel):
    media_ids: list[UUID] = Field(..., min_length=1, max_length=200)
    is_favorite: bool


class DuplicateCheckItem(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    file_size_bytes: int = Field(..., ge=0)


class DuplicateCheckRequest(BaseModel):
    files: list[DuplicateCheckItem] = Field(..., min_length=1, max_length=200)


class DuplicateMatch(BaseModel):
    index: int
    existing_id: UUID
    original_filename: str
    file_size_bytes: int
    media_type: Literal["photo", "video"]
    thumbnail_url: str | None = None
    taken_at: datetime | None = None


class DuplicateCheckResponse(BaseModel):
    duplicates: list[DuplicateMatch] = Field(default_factory=list)


class DirectUploadInitRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    mime_type: str | None = Field(default=None, max_length=120)
    file_size_bytes: int = Field(..., ge=1)
    album_id: UUID | None = None
    replace_media_id: UUID | None = None


class DirectUploadInitResponse(BaseModel):
    mode: Literal["vercel_blob", "proxy"]
    media_id: UUID | None = None
    storage_key: str | None = None
    pathname: str | None = None
    mime_type: str | None = None
    upload_grant_token: str | None = None


class AlbumCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    category: str = Field(default="Personal", min_length=1, max_length=64)
    cover_media_id: UUID | None = None
    event_date: date | None = None
    location_label: str | None = Field(default=None, max_length=200)
    tags: list[str] = Field(default_factory=list)
    is_favorite: bool = False


class AlbumUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    category: str | None = Field(default=None, min_length=1, max_length=64)
    cover_media_id: UUID | None = None
    clear_cover: bool = False
    event_date: date | None = None
    location_label: str | None = Field(default=None, max_length=200)
    tags: list[str] | None = None
    is_favorite: bool | None = None


class AlbumResponse(BaseModel):
    id: UUID
    title: str
    description: str | None = None
    category: str
    cover_media_id: UUID | None = None
    cover_url: str | None = None
    event_date: date | None = None
    location_label: str | None = None
    tags: list[str] = Field(default_factory=list)
    is_favorite: bool = False
    media_count: int = 0
    created_at: datetime
    updated_at: datetime


class AlbumDetailResponse(AlbumResponse):
    media: list[MediaItemResponse] = Field(default_factory=list)


class AlbumAddMediaRequest(BaseModel):
    media_ids: list[UUID] = Field(..., min_length=1, max_length=200)


class AlbumReorderRequest(BaseModel):
    media_ids: list[UUID] = Field(..., min_length=1, max_length=2000)


class TrashItemRef(BaseModel):
    item_type: Literal["photo", "video", "album", "journal", "document"]
    id: UUID


class TrashItemResponse(BaseModel):
    id: UUID
    item_type: Literal["photo", "video", "album", "journal", "document"]
    title: str
    subtitle: str | None = None
    file_size_bytes: int = 0
    thumbnail_url: str | None = None
    deleted_at: datetime
    days_remaining: int


class TrashListResponse(BaseModel):
    items: list[TrashItemResponse]
    total: int
    retention_days: int


class TrashBulkActionRequest(BaseModel):
    items: list[TrashItemRef] = Field(..., min_length=1, max_length=200)


class SearchResponse(BaseModel):
    query: str
    media: list[MediaItemResponse]
    albums: list[AlbumResponse]
    journals: list[dict] = Field(default_factory=list)
    events: list[dict] = Field(default_factory=list)
    people: list[dict] = Field(default_factory=list)
    places: list[dict] = Field(default_factory=list)
    documents: list[dict] = Field(default_factory=list)
    total: int
    available_tags: list[str] = Field(default_factory=list)
