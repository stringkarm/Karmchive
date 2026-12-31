import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

RecapPeriodType = Literal["monthly", "yearly", "custom"]


class RecapGenerateRequest(BaseModel):
    period_type: RecapPeriodType
    year: int | None = Field(default=None, ge=1900, le=2200)
    month: int | None = Field(default=None, ge=1, le=12)
    start_date: date | None = None
    end_date: date | None = None
    title: str | None = Field(default=None, max_length=180)


class RecapShareRequest(BaseModel):
    expires_in_days: int = Field(default=14, ge=1, le=90)


class RecapStats(BaseModel):
    total_photos: int = 0
    total_videos: int = 0
    total_journals: int = 0
    total_journal_words: int = 0
    total_events: int = 0
    total_milestones: int = 0
    total_albums: int = 0
    total_places_visited: int = 0
    total_places_saved: int = 0
    total_memories: int = 0
    favorite_memories: int = 0
    active_days: int = 0


class RecapMonthBucket(BaseModel):
    month_key: str
    label: str
    photos_count: int = 0
    videos_count: int = 0
    journals_count: int = 0
    events_count: int = 0
    total_count: int = 0
    sample_media_id: uuid.UUID | None = None
    sample_thumbnail_url: str | None = None


class RecapTagStat(BaseModel):
    tag: str
    count: int


class RecapPlaceSummary(BaseModel):
    id: uuid.UUID
    name: str
    address_label: str | None = None
    travel_collection: str | None = None
    visited_date: date | None = None
    has_visited: bool = False
    is_favorite: bool = False


class RecapAlbumSummary(BaseModel):
    id: uuid.UUID
    title: str
    category: str
    event_date: date | None = None
    media_count: int = 0
    is_favorite: bool = False
    cover_url: str | None = None


class RecapMilestoneSummary(BaseModel):
    id: uuid.UUID
    title: str
    event_type: str
    event_date: date
    location_label: str | None = None


class RecapMomentSummary(BaseModel):
    id: uuid.UUID
    moment_type: Literal["photo", "video", "journal", "event"]
    moment_date: date
    title: str
    subtitle: str | None = None
    location_label: str | None = None
    is_favorite: bool = False
    thumbnail_url: str | None = None


class RecapMediaPreview(BaseModel):
    id: uuid.UUID
    media_type: Literal["photo", "video"]
    caption: str | None = None
    taken_date: date | None = None
    location_label: str | None = None
    is_favorite: bool = False
    thumbnail_url: str | None = None
    preview_url: str | None = None


class RecapHighlightInfo(BaseModel):
    most_active_month_key: str | None = None
    most_active_month_label: str | None = None
    most_active_month_count: int = 0
    most_active_day: date | None = None
    most_active_day_count: int = 0


class RecapPayload(BaseModel):
    stats: RecapStats
    highlights: RecapHighlightInfo
    monthly_breakdown: list[RecapMonthBucket] = Field(default_factory=list)
    top_tags: list[RecapTagStat] = Field(default_factory=list)
    visited_places: list[RecapPlaceSummary] = Field(default_factory=list)
    favorite_albums: list[RecapAlbumSummary] = Field(default_factory=list)
    milestones: list[RecapMilestoneSummary] = Field(default_factory=list)
    memorable_moments: list[RecapMomentSummary] = Field(default_factory=list)
    collage_media: list[RecapMediaPreview] = Field(default_factory=list)
    top_moods: list[RecapTagStat] = Field(default_factory=list)
    has_data: bool = False
    timezone: str = "Asia/Manila"


class RecapResponse(BaseModel):
    id: uuid.UUID
    period_type: RecapPeriodType
    title: str
    start_date: date
    end_date: date
    generated_at: datetime
    is_shared: bool = False
    share_token: str | None = None
    share_expires_at: datetime | None = None
    share_url: str | None = None
    payload: RecapPayload


class SharedRecapResponse(BaseModel):
    title: str
    period_type: RecapPeriodType
    start_date: date
    end_date: date
    generated_at: datetime
    owner_display_name: str
    share_expires_at: datetime | None = None
    payload: RecapPayload
