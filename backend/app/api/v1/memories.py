from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.security import ensure_utc
from app.models.archive import MediaItem
from app.models.memories import CalendarEvent, JournalEntry
from app.models.user import User
from app.schemas.memories import (
    OnThisDayResponse,
    TimelineBucketResponse,
    TimelineItemResponse,
    TimelineResponse,
)
from app.services.media_service import build_signed_media_url, get_album_ids_map, serialize_media
from app.services.memory_service import (
    compute_on_this_day,
    get_user_today,
    get_user_tz,
    local_date_for_dt,
)

router = APIRouter(prefix="/memories", tags=["Memories & Timeline"])


@router.get("/on-this-day", response_model=OnThisDayResponse)
def get_on_this_day(
    target_date: date | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OnThisDayResponse:
    resolved = target_date or get_user_today(user)
    return compute_on_this_day(db, user, resolved)


@router.get("/timeline", response_model=TimelineResponse)
def get_life_timeline(
    granularity: Literal["day", "month", "year"] = Query(default="month"),
    item_type: Literal["all", "photo", "video", "journal", "event"] = Query(default="all"),
    year: int | None = Query(default=None),
    month: int | None = Query(default=None, ge=1, le=12),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    q: str | None = Query(default=None),
    favorite: bool | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TimelineResponse:
    tz = get_user_tz(user)
    entries: list[TimelineItemResponse] = []
    years_set: set[int] = set()

    # Photos & Videos
    if item_type in ("all", "photo", "video"):
        media_query = db.query(MediaItem).filter(
            MediaItem.user_id == user.id,
            MediaItem.deleted_at.is_(None),
        )
        if item_type in ("photo", "video"):
            media_query = media_query.filter(MediaItem.media_type == item_type)
        media_rows = media_query.all()
        album_map = get_album_ids_map(db, [m.id for m in media_rows])

        for m in media_rows:
            ref_dt = m.taken_at or m.created_at
            local_d = local_date_for_dt(ref_dt, tz)
            years_set.add(local_d.year)
            ser = serialize_media(m, album_ids=album_map.get(m.id, []))
            entries.append(
                TimelineItemResponse(
                    id=m.id,
                    item_type=m.media_type,  # type: ignore[arg-type]
                    item_date=local_d,
                    sort_timestamp=ensure_utc(ref_dt).timestamp(),
                    title=m.caption or m.original_filename,
                    subtitle=m.description,
                    location_label=m.location_label,
                    tags=list(m.tags or []),
                    is_favorite=bool(m.is_favorite),
                    thumbnail_url=build_signed_media_url(m.id, m.user_id, "thumbnail") if m.thumbnail_key else None,
                    media=ser,
                )
            )

    # Journal Entries (published only)
    if item_type in ("all", "journal"):
        journals = (
            db.query(JournalEntry)
            .filter(
                JournalEntry.user_id == user.id,
                JournalEntry.deleted_at.is_(None),
                JournalEntry.is_draft.is_(False),
            )
            .all()
        )
        for j in journals:
            years_set.add(j.entry_date.year)
            snippet = (j.content_text or "")[:180]
            entries.append(
                TimelineItemResponse(
                    id=j.id,
                    item_type="journal",
                    item_date=j.entry_date,
                    sort_timestamp=ensure_utc(j.updated_at).timestamp(),
                    title=j.title,
                    subtitle=snippet,
                    location_label=j.location_label,
                    tags=list(j.tags or []),
                    is_favorite=bool(j.is_favorite),
                    journal_mood=j.mood,
                )
            )

    # Calendar Events
    if item_type in ("all", "event"):
        events = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()
        for ev in events:
            years_set.add(ev.event_date.year)
            entries.append(
                TimelineItemResponse(
                    id=ev.id,
                    item_type="event",
                    item_date=ev.event_date,
                    sort_timestamp=float(ev.event_date.toordinal() * 86400),
                    title=ev.title,
                    subtitle=ev.description,
                    location_label=ev.location_label,
                    tags=list(ev.tags or []),
                    is_favorite=bool(ev.is_favorite),
                    event_type=ev.event_type,
                )
            )

    # Apply filters
    term = q.strip().lower() if q and q.strip() else None
    filtered: list[TimelineItemResponse] = []
    for item in entries:
        if year is not None and item.item_date.year != year:
            continue
        if month is not None and item.item_date.month != month:
            continue
        if date_from is not None and item.item_date < date_from:
            continue
        if date_to is not None and item.item_date > date_to:
            continue
        if favorite is not None and item.is_favorite != favorite:
            continue
        if term and not (
            term in item.title.lower()
            or term in (item.subtitle or "").lower()
            or term in (item.location_label or "").lower()
            or any(term in t.lower() for t in item.tags)
        ):
            continue
        filtered.append(item)

    filtered.sort(key=lambda x: (x.item_date.toordinal(), x.sort_timestamp), reverse=True)

    # Bucket chronologically
    buckets_map: dict[str, TimelineBucketResponse] = {}
    bucket_order: list[str] = []
    for item in filtered:
        d = item.item_date
        if granularity == "year":
            key = f"{d.year}"
            label = f"{d.year}"
        elif granularity == "day":
            key = d.isoformat()
            label = d.strftime("%B %d, %Y")
        else:
            key = f"{d.year}-{d.month:02d}"
            label = d.strftime("%B %Y")

        if key not in buckets_map:
            buckets_map[key] = TimelineBucketResponse(key=key, label=label, count=0, items=[])
            bucket_order.append(key)
        buckets_map[key].items.append(item)
        buckets_map[key].count += 1

    return TimelineResponse(
        granularity=granularity,
        total=len(filtered),
        available_years=sorted(years_set, reverse=True),
        buckets=[buckets_map[k] for k in bucket_order],
    )
