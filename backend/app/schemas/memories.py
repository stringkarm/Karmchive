from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.archive import MediaItemResponse

EventTypeLiteral = Literal[
    "birthday",
    "anniversary",
    "special_occasion",
    "reminder",
    "deadline",
    "travel",
    "milestone",
    "note",
]


class JournalCreateRequest(BaseModel):
    title: str = Field(default="Untitled Entry", max_length=240)
    content_html: str = Field(default="", max_length=200000)
    entry_date: date | None = None
    mood: str | None = Field(default=None, max_length=32)
    prompt_used: str | None = Field(default=None, max_length=200)
    tags: list[str] = Field(default_factory=list)
    location_label: str | None = Field(default=None, max_length=200)
    is_private: bool = True
    is_favorite: bool = False
    is_draft: bool = False
    media_ids: list[UUID] = Field(default_factory=list)


class JournalUpdateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=240)
    content_html: str | None = Field(default=None, max_length=200000)
    entry_date: date | None = None
    mood: str | None = Field(default=None, max_length=32)
    prompt_used: str | None = Field(default=None, max_length=200)
    tags: list[str] | None = None
    location_label: str | None = Field(default=None, max_length=200)
    is_private: bool | None = None
    is_favorite: bool | None = None
    is_draft: bool | None = None
    media_ids: list[UUID] | None = None


class JournalEntryResponse(BaseModel):
    id: UUID
    title: str
    content_html: str
    content_text: str
    word_count: int
    entry_date: date
    mood: str | None = None
    prompt_used: str | None = None
    tags: list[str] = Field(default_factory=list)
    location_label: str | None = None
    is_private: bool = True
    is_favorite: bool = False
    is_draft: bool = False
    media: list[MediaItemResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class JournalListResponse(BaseModel):
    items: list[JournalEntryResponse]
    total: int
    available_tags: list[str] = Field(default_factory=list)
    moods_summary: dict[str, int] = Field(default_factory=dict)


class CalendarEventCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    event_type: EventTypeLiteral = "reminder"
    event_date: date
    end_date: date | None = None
    event_time: str | None = Field(default=None, max_length=10)
    is_all_day: bool = True
    is_recurring_yearly: bool = False
    location_label: str | None = Field(default=None, max_length=200)
    tags: list[str] = Field(default_factory=list)
    color: str = Field(default="walnut", max_length=24)
    is_favorite: bool = False


class CalendarEventUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    event_type: EventTypeLiteral | None = None
    event_date: date | None = None
    end_date: date | None = None
    event_time: str | None = Field(default=None, max_length=10)
    is_all_day: bool | None = None
    is_recurring_yearly: bool | None = None
    location_label: str | None = Field(default=None, max_length=200)
    tags: list[str] | None = None
    color: str | None = Field(default=None, max_length=24)
    is_favorite: bool | None = None


class CalendarEventResponse(BaseModel):
    id: UUID
    title: str
    description: str | None = None
    event_type: EventTypeLiteral
    event_date: date
    end_date: date | None = None
    event_time: str | None = None
    is_all_day: bool = True
    is_recurring_yearly: bool = False
    location_label: str | None = None
    tags: list[str] = Field(default_factory=list)
    color: str = "walnut"
    is_favorite: bool = False
    created_at: datetime
    updated_at: datetime


class UpcomingEventResponse(BaseModel):
    event: CalendarEventResponse
    occurrence_date: date
    days_until: int
    years_count: int | None = None


class CalendarDaySummary(BaseModel):
    date: date
    photos_count: int = 0
    videos_count: int = 0
    journals_count: int = 0
    events_count: int = 0
    total_count: int = 0
    event_types: list[str] = Field(default_factory=list)
    sample_thumbnail_url: str | None = None


class CalendarSummaryResponse(BaseModel):
    start_date: date
    end_date: date
    days: dict[str, CalendarDaySummary]


class CalendarDayDetailResponse(BaseModel):
    date: date
    photos: list[MediaItemResponse] = Field(default_factory=list)
    videos: list[MediaItemResponse] = Field(default_factory=list)
    journals: list[JournalEntryResponse] = Field(default_factory=list)
    events: list[CalendarEventResponse] = Field(default_factory=list)


class OnThisDayYearGroup(BaseModel):
    year: int
    years_ago: int
    photos: list[MediaItemResponse] = Field(default_factory=list)
    videos: list[MediaItemResponse] = Field(default_factory=list)
    journals: list[JournalEntryResponse] = Field(default_factory=list)
    events: list[CalendarEventResponse] = Field(default_factory=list)


class OnThisDayResponse(BaseModel):
    target_date: date
    groups: list[OnThisDayYearGroup] = Field(default_factory=list)
    total_memories: int = 0


class TimelineItemResponse(BaseModel):
    id: UUID
    item_type: Literal["photo", "video", "journal", "event"]
    item_date: date
    sort_timestamp: float
    title: str
    subtitle: str | None = None
    location_label: str | None = None
    tags: list[str] = Field(default_factory=list)
    is_favorite: bool = False
    thumbnail_url: str | None = None
    media: MediaItemResponse | None = None
    journal_mood: str | None = None
    event_type: str | None = None


class TimelineBucketResponse(BaseModel):
    key: str
    label: str
    count: int
    items: list[TimelineItemResponse]


class TimelineResponse(BaseModel):
    granularity: Literal["day", "month", "year"]
    total: int
    available_years: list[int]
    buckets: list[TimelineBucketResponse]
