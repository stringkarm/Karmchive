import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import ensure_utc, utcnow
from app.models.archive import MediaItem
from app.models.memories import CalendarEvent, JournalEntry
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.memories import (
    CalendarDayDetailResponse,
    CalendarDaySummary,
    CalendarEventCreateRequest,
    CalendarEventResponse,
    CalendarEventUpdateRequest,
    CalendarSummaryResponse,
    UpcomingEventResponse,
)
from app.services.media_service import build_signed_media_url, get_album_ids_map, normalize_tags, serialize_media
from app.services.memory_service import (
    compute_upcoming_events,
    event_occurs_on_date,
    get_user_tz,
    local_date_for_dt,
    safe_replace_year,
    serialize_event,
    serialize_journal,
)
from app.services.user_service import log_activity

router = APIRouter(prefix="/calendar", tags=["Memory Calendar"])


@router.get("/events", response_model=list[CalendarEventResponse])
def list_events(
    event_type: str | None = Query(default=None),
    year: int | None = Query(default=None),
    month: int | None = Query(default=None, ge=1, le=12),
    q: str | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[CalendarEventResponse]:
    rows = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()
    if event_type and event_type != "all":
        rows = [e for e in rows if e.event_type == event_type]
    if year is not None:
        rows = [e for e in rows if e.is_recurring_yearly and year >= e.event_date.year or e.event_date.year == year]
    if month is not None:
        rows = [e for e in rows if e.event_date.month == month]
    if q and q.strip():
        term = q.strip().lower()
        rows = [
            e
            for e in rows
            if term in e.title.lower()
            or term in (e.description or "").lower()
            or term in (e.location_label or "").lower()
            or any(term in t.lower() for t in (e.tags or []))
        ]
    rows.sort(key=lambda e: (e.event_date.toordinal(), e.title.lower()))
    return [serialize_event(e) for e in rows]


@router.post("/events", response_model=CalendarEventResponse, status_code=status.HTTP_201_CREATED)
def create_event(
    payload: CalendarEventCreateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CalendarEventResponse:
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Event title is required.")
    if payload.end_date and payload.end_date < payload.event_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="End date cannot be earlier than start date.",
        )

    ev = CalendarEvent(
        user_id=user.id,
        title=title[:200],
        description=payload.description.strip() if payload.description else None,
        event_type=payload.event_type,
        event_date=payload.event_date,
        end_date=payload.end_date,
        event_time=payload.event_time.strip()[:10] if payload.event_time and not payload.is_all_day else None,
        is_all_day=payload.is_all_day,
        is_recurring_yearly=payload.is_recurring_yearly,
        location_label=payload.location_label.strip()[:200] if payload.location_label else None,
        tags=normalize_tags(payload.tags),
        color=payload.color.strip()[:24] or "walnut",
        is_favorite=payload.is_favorite,
    )
    db.add(ev)
    db.flush()
    log_activity(
        db,
        user_id=user.id,
        action="calendar.event_created",
        entity_type="event",
        entity_id=str(ev.id),
        summary=f"Added {ev.event_type.replace('_', ' ')} “{ev.title}”",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(ev)
    return serialize_event(ev)


@router.patch("/events/{event_id}", response_model=CalendarEventResponse)
def update_event(
    event_id: uuid.UUID,
    payload: CalendarEventUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CalendarEventResponse:
    ev = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.id == event_id, CalendarEvent.user_id == user.id)
        .first()
    )
    if ev is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found.")

    data = payload.model_dump(exclude_unset=True)
    if "title" in data:
        cleaned = (data["title"] or "").strip()
        if not cleaned:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Title cannot be empty.")
        ev.title = cleaned[:200]
    for field in ("description", "location_label", "color"):
        if field in data:
            val = data[field]
            setattr(ev, field, val.strip() if isinstance(val, str) and val.strip() else None)
    if "color" in data and not ev.color:
        ev.color = "walnut"
    for field in ("event_type", "event_date", "end_date", "is_all_day", "is_recurring_yearly", "is_favorite"):
        if field in data and data[field] is not None:
            setattr(ev, field, data[field])
    if "event_time" in data:
        ev.event_time = data["event_time"].strip()[:10] if data["event_time"] else None
    if ev.is_all_day:
        ev.event_time = None
    if "tags" in data:
        ev.tags = normalize_tags(data["tags"])
    if ev.end_date and ev.end_date < ev.event_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="End date cannot be earlier than start date.",
        )

    ev.updated_at = utcnow()
    db.commit()
    db.refresh(ev)
    return serialize_event(ev)


@router.delete("/events/{event_id}", response_model=MessageResponse)
def delete_event(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    ev = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.id == event_id, CalendarEvent.user_id == user.id)
        .first()
    )
    if ev is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found.")
    db.delete(ev)
    db.commit()
    return MessageResponse(message="Event deleted.")


@router.get("/upcoming", response_model=list[UpcomingEventResponse])
def get_upcoming_events(
    horizon_days: int = Query(default=90, ge=1, le=365),
    limit: int = Query(default=20, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[UpcomingEventResponse]:
    return compute_upcoming_events(db, user, horizon_days=horizon_days, limit=limit)


@router.get("/summary", response_model=CalendarSummaryResponse)
def get_calendar_summary(
    start_date: date = Query(...),
    end_date: date = Query(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CalendarSummaryResponse:
    if end_date < start_date:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid date range.")
    if (end_date - start_date).days > 370:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Range cannot exceed 370 days.")

    tz = get_user_tz(user)
    days: dict[str, CalendarDaySummary] = {}

    def _get_day(d: date) -> CalendarDaySummary:
        key = d.isoformat()
        if key not in days:
            days[key] = CalendarDaySummary(date=d)
        return days[key]

    # Media items in range (converted to user's timezone, sorted newest first so each date circle shows the most recent photo).
    media_rows = (
        db.query(MediaItem)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .all()
    )
    media_rows.sort(
        key=lambda m: (
            ensure_utc(m.taken_at or m.created_at),
            ensure_utc(m.created_at),
        ),
        reverse=True,
    )
    for m in media_rows:
        local_d = local_date_for_dt(m.taken_at or m.created_at, tz)
        if start_date <= local_d <= end_date:
            summary = _get_day(local_d)
            if m.media_type == "photo":
                summary.photos_count += 1
            else:
                summary.videos_count += 1
            summary.total_count += 1
            if summary.sample_thumbnail_url is None:
                if m.thumbnail_key:
                    summary.sample_thumbnail_url = build_signed_media_url(m.id, m.user_id, "thumbnail")
                elif m.media_type == "photo":
                    summary.sample_thumbnail_url = build_signed_media_url(m.id, m.user_id, "original")

    # Journal entries in range.
    journal_rows = (
        db.query(JournalEntry)
        .filter(
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
            JournalEntry.entry_date >= start_date,
            JournalEntry.entry_date <= end_date,
        )
        .all()
    )
    for j in journal_rows:
        summary = _get_day(j.entry_date)
        summary.journals_count += 1
        summary.total_count += 1

    # Calendar events (including multi-day & yearly recurring events).
    event_rows = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()
    for ev in event_rows:
        if ev.is_recurring_yearly:
            for yr in range(start_date.year, end_date.year + 1):
                if yr < ev.event_date.year:
                    continue
                occ = safe_replace_year(ev.event_date, yr)
                if start_date <= occ <= end_date:
                    summary = _get_day(occ)
                    summary.events_count += 1
                    summary.total_count += 1
                    if ev.event_type not in summary.event_types:
                        summary.event_types.append(ev.event_type)
        else:
            ev_end = ev.end_date if ev.end_date and ev.end_date >= ev.event_date else ev.event_date
            cur = max(start_date, ev.event_date)
            stop = min(end_date, ev_end)
            while cur <= stop:
                summary = _get_day(cur)
                summary.events_count += 1
                summary.total_count += 1
                if ev.event_type not in summary.event_types:
                    summary.event_types.append(ev.event_type)
                cur += timedelta(days=1)

    return CalendarSummaryResponse(start_date=start_date, end_date=end_date, days=days)


@router.get("/day/{day_date}", response_model=CalendarDayDetailResponse)
def get_calendar_day(
    day_date: date,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CalendarDayDetailResponse:
    tz = get_user_tz(user)

    media_rows = (
        db.query(MediaItem)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .all()
    )
    day_media = [m for m in media_rows if local_date_for_dt(m.taken_at or m.created_at, tz) == day_date]
    day_media.sort(
        key=lambda m: (
            ensure_utc(m.taken_at or m.created_at),
            ensure_utc(m.created_at),
        ),
        reverse=True,
    )
    album_map = get_album_ids_map(db, [m.id for m in day_media])

    photos = [serialize_media(m, album_ids=album_map.get(m.id, [])) for m in day_media if m.media_type == "photo"]
    videos = [serialize_media(m, album_ids=album_map.get(m.id, [])) for m in day_media if m.media_type == "video"]

    journal_rows = (
        db.query(JournalEntry)
        .filter(
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
            JournalEntry.entry_date == day_date,
        )
        .order_by(JournalEntry.updated_at.desc())
        .all()
    )
    journals = [serialize_journal(db, j) for j in journal_rows]

    event_rows = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()
    events = [serialize_event(ev) for ev in event_rows if event_occurs_on_date(ev, day_date)]

    return CalendarDayDetailResponse(
        date=day_date,
        photos=photos,
        videos=videos,
        journals=journals,
        events=events,
    )
