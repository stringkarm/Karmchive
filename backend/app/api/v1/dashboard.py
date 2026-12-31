import hashlib
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import utcnow
from app.models.archive import Album, MediaItem
from app.models.memories import CalendarEvent, JournalEntry
from app.models.personal import DocumentItem, Person, SavedPlace
from app.models.user import ActivityLog, DEFAULT_DASHBOARD_WIDGETS, User
from app.api.v1.places import _serialize_place
from app.schemas.dashboard import DashboardResponse, DashboardStats, UpdateWidgetsRequest
from app.schemas.user import ActivityLogResponse, DashboardWidgetConfig
from app.services.media_service import get_album_ids_map, serialize_album, serialize_media
from app.services.memory_service import (
    compute_on_this_day,
    compute_upcoming_events,
    get_user_today,
    serialize_journal,
)
from app.services.user_service import build_storage_summary, log_activity

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])

ALLOWED_WIDGET_IDS = {item["id"] for item in DEFAULT_DASHBOARD_WIDGETS}


@router.get("", response_model=DashboardResponse)
def get_dashboard(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DashboardResponse:
    prefs = user.preferences
    sorted_widgets = [
        DashboardWidgetConfig(**w)
        for w in sorted(prefs.dashboard_widgets or DEFAULT_DASHBOARD_WIDGETS, key=lambda x: x.get("order", 0))
    ]

    recent_activity = (
        db.query(ActivityLog)
        .filter(ActivityLog.user_id == user.id)
        .order_by(ActivityLog.created_at.desc())
        .limit(10)
        .all()
    )

    photos_count = (
        db.query(func.count(MediaItem.id))
        .filter(
            MediaItem.user_id == user.id,
            MediaItem.media_type == "photo",
            MediaItem.deleted_at.is_(None),
        )
        .scalar()
        or 0
    )
    videos_count = (
        db.query(func.count(MediaItem.id))
        .filter(
            MediaItem.user_id == user.id,
            MediaItem.media_type == "video",
            MediaItem.deleted_at.is_(None),
        )
        .scalar()
        or 0
    )
    albums_count = (
        db.query(func.count(Album.id))
        .filter(Album.user_id == user.id, Album.deleted_at.is_(None))
        .scalar()
        or 0
    )

    recent_photo_rows = (
        db.query(MediaItem)
        .filter(
            MediaItem.user_id == user.id,
            MediaItem.media_type == "photo",
            MediaItem.deleted_at.is_(None),
        )
        .order_by(MediaItem.created_at.desc())
        .limit(6)
        .all()
    )
    recent_video_rows = (
        db.query(MediaItem)
        .filter(
            MediaItem.user_id == user.id,
            MediaItem.media_type == "video",
            MediaItem.deleted_at.is_(None),
        )
        .order_by(MediaItem.created_at.desc())
        .limit(4)
        .all()
    )
    recent_album_rows = (
        db.query(Album)
        .filter(Album.user_id == user.id, Album.deleted_at.is_(None))
        .order_by(Album.updated_at.desc())
        .limit(4)
        .all()
    )

    all_media_ids = [m.id for m in recent_photo_rows + recent_video_rows]
    album_map = get_album_ids_map(db, all_media_ids)

    # Deterministic Memory of the Day chosen from actual user photos (never fabricated).
    memory_of_the_day = None
    if photos_count > 0:
        day_seed = utcnow().strftime("%Y-%m-%d")
        digest = hashlib.sha256(f"{user.id}:{day_seed}".encode("utf-8")).digest()
        offset = int.from_bytes(digest[:4], "big") % int(photos_count)
        motd_row = (
            db.query(MediaItem)
            .filter(
                MediaItem.user_id == user.id,
                MediaItem.media_type == "photo",
                MediaItem.deleted_at.is_(None),
            )
            .order_by(MediaItem.created_at.asc())
            .offset(offset)
            .limit(1)
            .first()
        )
        if motd_row is not None:
            memory_of_the_day = serialize_media(motd_row).model_dump(mode="json")

    journal_entries_count = (
        db.query(func.count(JournalEntry.id))
        .filter(
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
            JournalEntry.is_draft.is_(False),
        )
        .scalar()
        or 0
    )
    events_total_count = (
        db.query(func.count(CalendarEvent.id))
        .filter(CalendarEvent.user_id == user.id)
        .scalar()
        or 0
    )
    upcoming_list = compute_upcoming_events(db, user, horizon_days=90, limit=5)

    recent_journal_rows = (
        db.query(JournalEntry)
        .filter(
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
            JournalEntry.is_draft.is_(False),
        )
        .order_by(JournalEntry.entry_date.desc(), JournalEntry.updated_at.desc())
        .limit(4)
        .all()
    )

    otd = compute_on_this_day(db, user, get_user_today(user))
    otd_flat: list[dict] = []
    for g in otd.groups:
        for p in g.photos[:2]:
            otd_flat.append({"type": "photo", "year": g.year, "years_ago": g.years_ago, "title": p.caption or p.original_filename, "thumbnail_url": p.thumbnail_url})
        for j in g.journals[:2]:
            otd_flat.append({"type": "journal", "year": g.year, "years_ago": g.years_ago, "title": j.title, "thumbnail_url": None})
        for ev in g.events[:2]:
            otd_flat.append({"type": "event", "year": g.year, "years_ago": g.years_ago, "title": ev.title, "thumbnail_url": None})

    saved_places_count = db.query(func.count(SavedPlace.id)).filter(SavedPlace.user_id == user.id).scalar() or 0
    people_count = db.query(func.count(Person.id)).filter(Person.user_id == user.id).scalar() or 0
    documents_count = (
        db.query(func.count(DocumentItem.id))
        .filter(DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_(None))
        .scalar()
        or 0
    )
    recent_place_rows = (
        db.query(SavedPlace)
        .filter(SavedPlace.user_id == user.id)
        .order_by(SavedPlace.updated_at.desc())
        .limit(4)
        .all()
    )

    stats = DashboardStats(
        photos_count=int(photos_count),
        videos_count=int(videos_count),
        albums_count=int(albums_count),
        journal_entries_count=int(journal_entries_count),
        upcoming_events_count=len(upcoming_list),
        saved_places_count=int(saved_places_count),
        people_count=int(people_count),
        documents_count=int(documents_count),
        total_memories=int(photos_count) + int(videos_count) + int(journal_entries_count) + int(events_total_count),
    )

    return DashboardResponse(
        stats=stats,
        storage=build_storage_summary(user),
        widgets=sorted_widgets,
        recent_photos=[
            serialize_media(m, album_ids=album_map.get(m.id, [])).model_dump(mode="json")
            for m in recent_photo_rows
        ],
        recent_videos=[
            serialize_media(m, album_ids=album_map.get(m.id, [])).model_dump(mode="json")
            for m in recent_video_rows
        ],
        recent_journals=[serialize_journal(db, j).model_dump(mode="json") for j in recent_journal_rows],
        upcoming_events=[u.model_dump(mode="json") for u in upcoming_list],
        recent_albums=[serialize_album(db, a).model_dump(mode="json") for a in recent_album_rows],
        recent_places=[_serialize_place(db, pl).model_dump(mode="json") for pl in recent_place_rows],
        memory_of_the_day=memory_of_the_day,
        on_this_day=otd_flat[:6],
        recent_activity=[ActivityLogResponse.model_validate(item) for item in recent_activity],
    )


@router.patch("/widgets", response_model=list[DashboardWidgetConfig])
def update_dashboard_widgets(
    payload: UpdateWidgetsRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[DashboardWidgetConfig]:
    seen: set[str] = set()
    normalized: list[dict] = []
    for idx, widget in enumerate(sorted(payload.widgets, key=lambda w: w.order)):
        if widget.id not in ALLOWED_WIDGET_IDS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown dashboard widget id: {widget.id}",
            )
        if widget.id in seen:
            continue
        seen.add(widget.id)
        normalized.append(
            {
                "id": widget.id,
                "label": widget.label,
                "visible": widget.visible,
                "order": len(normalized),
            }
        )

    # Ensure any omitted default widget stays preserved at the end.
    for default_widget in DEFAULT_DASHBOARD_WIDGETS:
        if default_widget["id"] not in seen:
            normalized.append({**default_widget, "order": len(normalized)})

    user.preferences.dashboard_widgets = normalized
    log_activity(
        db,
        user_id=user.id,
        action="dashboard.customized",
        entity_type="preferences",
        entity_id=str(user.preferences.id),
        summary="Customized dashboard widgets layout",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return [DashboardWidgetConfig(**w) for w in normalized]
