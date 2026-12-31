from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.archive import AlbumResponse, MediaItemResponse


class ImportantDateItem(BaseModel):
    label: str = Field(..., min_length=1, max_length=100)
    date: str = Field(..., min_length=4, max_length=20)


class PersonCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    relationship_label: str | None = Field(default=None, max_length=80)
    birthday: date | None = None
    important_dates: list[ImportantDateItem] = Field(default_factory=list)
    notes: str | None = Field(default=None, max_length=4000)
    tags: list[str] = Field(default_factory=list)
    is_favorite: bool = False


class PersonUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    relationship_label: str | None = Field(default=None, max_length=80)
    birthday: date | None = None
    important_dates: list[ImportantDateItem] | None = None
    notes: str | None = Field(default=None, max_length=4000)
    tags: list[str] | None = None
    is_favorite: bool | None = None


class PersonResponse(BaseModel):
    id: UUID
    name: str
    relationship_label: str | None = None
    birthday: date | None = None
    important_dates: list[ImportantDateItem] = Field(default_factory=list)
    notes: str | None = None
    tags: list[str] = Field(default_factory=list)
    has_avatar: bool = False
    avatar_url: str | None = None
    is_favorite: bool = False
    media_count: int = 0
    albums_count: int = 0
    created_at: datetime
    updated_at: datetime


class PersonDetailResponse(PersonResponse):
    media: list[MediaItemResponse] = Field(default_factory=list)
    albums: list[AlbumResponse] = Field(default_factory=list)


class LinkIdsRequest(BaseModel):
    ids: list[UUID] = Field(..., min_length=1, max_length=200)


class PlaceCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    address_label: str | None = Field(default=None, max_length=255)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    has_visited: bool = False
    visited_date: date | None = None
    travel_notes: str | None = Field(default=None, max_length=4000)
    travel_collection: str | None = Field(default=None, max_length=120)
    tags: list[str] = Field(default_factory=list)
    is_favorite: bool = False


class PlaceUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    address_label: str | None = Field(default=None, max_length=255)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    has_visited: bool | None = None
    visited_date: date | None = None
    travel_notes: str | None = Field(default=None, max_length=4000)
    travel_collection: str | None = Field(default=None, max_length=120)
    tags: list[str] | None = None
    is_favorite: bool | None = None


class PlaceResponse(BaseModel):
    id: UUID
    name: str
    description: str | None = None
    address_label: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    has_visited: bool = False
    visited_date: date | None = None
    travel_notes: str | None = None
    travel_collection: str | None = None
    tags: list[str] = Field(default_factory=list)
    is_favorite: bool = False
    media_count: int = 0
    cover_url: str | None = None
    created_at: datetime
    updated_at: datetime


class PlaceDetailResponse(PlaceResponse):
    media: list[MediaItemResponse] = Field(default_factory=list)


class PlaceListResponse(BaseModel):
    items: list[PlaceResponse]
    collections: list[str] = Field(default_factory=list)


class LetterCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=240)
    body_html: str = Field(default="", max_length=200000)
    unlock_date: date
    tags: list[str] = Field(default_factory=list)
    is_favorite: bool = False
    media_ids: list[UUID] = Field(default_factory=list)


class LetterUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    tags: list[str] | None = None
    is_favorite: bool | None = None


class LetterResponse(BaseModel):
    id: UUID
    title: str
    unlock_date: date
    written_date: date
    opened_at: datetime | None = None
    is_locked: bool
    days_until_unlock: int
    tags: list[str] = Field(default_factory=list)
    is_favorite: bool = False
    attachments_count: int = 0
    body_html: str | None = None
    body_text: str | None = None
    media: list[MediaItemResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class DocumentUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    category: str | None = Field(default=None, min_length=1, max_length=64)
    description: str | None = Field(default=None, max_length=2000)
    tags: list[str] | None = None
    is_favorite: bool | None = None


class DocumentResponse(BaseModel):
    id: UUID
    title: str
    original_filename: str
    mime_type: str
    category: str
    description: str | None = None
    tags: list[str] = Field(default_factory=list)
    file_size_bytes: int
    is_sensitive: bool
    is_encrypted: bool
    is_favorite: bool
    preview_url: str
    download_url: str
    created_at: datetime
    updated_at: datetime


class DocumentListResponse(BaseModel):
    items: list[DocumentResponse]
    total: int
    available_tags: list[str] = Field(default_factory=list)
    categories: list[str] = Field(default_factory=list)
