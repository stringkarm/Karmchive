from typing import Any

from pydantic import BaseModel, Field

from app.schemas.user import ActivityLogResponse, DashboardWidgetConfig, StorageSummary


class DashboardStats(BaseModel):
    photos_count: int = 0
    videos_count: int = 0
    albums_count: int = 0
    journal_entries_count: int = 0
    upcoming_events_count: int = 0
    saved_places_count: int = 0
    people_count: int = 0
    documents_count: int = 0
    total_memories: int = 0


class DashboardResponse(BaseModel):
    stats: DashboardStats
    storage: StorageSummary
    widgets: list[DashboardWidgetConfig]
    recent_photos: list[dict[str, Any]] = Field(default_factory=list)
    recent_videos: list[dict[str, Any]] = Field(default_factory=list)
    recent_journals: list[dict[str, Any]] = Field(default_factory=list)
    upcoming_events: list[dict[str, Any]] = Field(default_factory=list)
    recent_albums: list[dict[str, Any]] = Field(default_factory=list)
    recent_places: list[dict[str, Any]] = Field(default_factory=list)
    memory_of_the_day: dict[str, Any] | None = None
    on_this_day: list[dict[str, Any]] = Field(default_factory=list)
    recent_activity: list[ActivityLogResponse] = Field(default_factory=list)


class UpdateWidgetsRequest(BaseModel):
    widgets: list[DashboardWidgetConfig] = Field(..., min_length=1, max_length=20)
