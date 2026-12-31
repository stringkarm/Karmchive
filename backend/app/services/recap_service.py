import calendar
import uuid
from collections import Counter, defaultdict
from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.security import ensure_utc, utcnow
from app.models.archive import Album, AlbumMedia, MediaItem
from app.models.memories import CalendarEvent, JournalEntry
from app.models.personal import SavedPlace
from app.models.recap import RecapSnapshot
from app.models.user import User
from app.schemas.recap import (
    RecapAlbumSummary,
    RecapGenerateRequest,
    RecapHighlightInfo,
    RecapMediaPreview,
    RecapMilestoneSummary,
    RecapMomentSummary,
    RecapMonthBucket,
    RecapPayload,
    RecapPeriodType,
    RecapPlaceSummary,
    RecapResponse,
    RecapStats,
    RecapTagStat,
    SharedRecapResponse,
)
from app.services.media_service import build_signed_media_url, resolve_album_cover_url
from app.services.memory_service import get_user_tz, local_date_for_dt

MAX_CUSTOM_SPAN_DAYS = 3660  # 10 years max
MILESTONE_TYPES = {"milestone", "birthday", "anniversary", "special_occasion"}


def resolve_period_bounds(req: RecapGenerateRequest, tz: ZoneInfo) -> tuple[date, date, str]:
    """Validate and resolve recap date bounds and default title."""
    now_local = datetime.now(tz).date()

    if req.period_type == "yearly":
        year = req.year or now_local.year
        start = date(year, 1, 1)
        end = date(year, 12, 31)
        default_title = f"{year} Year in Review"
    elif req.period_type == "monthly":
        year = req.year or now_local.year
        month = req.month or now_local.month
        last_day = calendar.monthrange(year, month)[1]
        start = date(year, month, 1)
        end = date(year, month, last_day)
        month_name = calendar.month_name[month]
        default_title = f"{month_name} {year} Recap"
    else:
        if not req.start_date or not req.end_date:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Custom recaps require both start_date and end_date.",
            )
        if req.end_date < req.start_date:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="end_date must be on or after start_date.",
            )
        if (req.end_date - req.start_date).days > MAX_CUSTOM_SPAN_DAYS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Custom recap range cannot exceed 10 years.",
            )
        start = req.start_date
        end = req.end_date
        default_title = f"{start.strftime('%b %d, %Y')} – {end.strftime('%b %d, %Y')} Recap"

    title = (req.title or "").strip()[:180] or default_title
    return start, end, title


def _iter_months(start: date, end: date) -> list[tuple[int, int]]:
    months: list[tuple[int, int]] = []
    year, month = start.year, start.month
    while (year, month) <= (end.year, end.month):
        months.append((year, month))
        if month == 12:
            year += 1
            month = 1
        else:
            month += 1
    return months


def _month_key(year: int, month: int) -> str:
    return f"{year:04d}-{month:02d}"


def _month_label(year: int, month: int, include_year: bool = False) -> str:
    name = calendar.month_abbr[month]
    return f"{name} {year}" if include_year else name


def _short_text(value: str | None, limit: int = 120) -> str | None:
    if not value:
        return None
    clean = " ".join(value.split()).strip()
    if not clean:
        return None
    if len(clean) <= limit:
        return clean
    return clean[: limit - 1].rstrip() + "…"


def compute_recap_payload(
    db: Session,
    user: User,
    start_date: date,
    end_date: date,
) -> dict:
    """Compute a strictly factual recap payload from the user's real, non-deleted data.

    Privacy & integrity guarantees:
    - NEVER reads or touches Private Vault tables (`vault_configs`, `vault_items`).
    - NEVER fabricates stats, memories, places, or highlights when archive is empty.
    - NEVER stores raw private journal HTML/bodies or signed URLs in the snapshot JSON.
    - Only counts places as visited when `has_visited` is explicitly True.
    """
    tz = get_user_tz(user)
    include_year_in_label = start_date.year != end_date.year

    # 1. Media items (non-deleted) mapped into user's local timezone date
    all_media = (
        db.query(MediaItem)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .all()
    )
    media_in_range: list[tuple[MediaItem, date]] = []
    for m in all_media:
        local_d = local_date_for_dt(m.taken_at or m.created_at, tz)
        if start_date <= local_d <= end_date:
            media_in_range.append((m, local_d))

    # 2. Journal entries (non-deleted, non-draft)
    journals_in_range = (
        db.query(JournalEntry)
        .filter(
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
            JournalEntry.is_draft.is_(False),
            JournalEntry.entry_date >= start_date,
            JournalEntry.entry_date <= end_date,
        )
        .order_by(JournalEntry.entry_date.asc())
        .all()
    )

    # 3. Calendar events in range
    events_in_range = (
        db.query(CalendarEvent)
        .filter(
            CalendarEvent.user_id == user.id,
            CalendarEvent.event_date >= start_date,
            CalendarEvent.event_date <= end_date,
        )
        .order_by(CalendarEvent.event_date.asc())
        .all()
    )

    # 4. Saved places within range (visited vs saved kept explicitly separate)
    all_places = db.query(SavedPlace).filter(SavedPlace.user_id == user.id).all()
    visited_places_rows: list[SavedPlace] = []
    saved_places_in_range: list[SavedPlace] = []
    for p in all_places:
        if p.has_visited:
            ref_d = p.visited_date or local_date_for_dt(p.created_at, tz)
            if start_date <= ref_d <= end_date:
                visited_places_rows.append(p)
                saved_places_in_range.append(p)
        else:
            ref_d = local_date_for_dt(p.created_at, tz)
            if start_date <= ref_d <= end_date:
                saved_places_in_range.append(p)

    # 5. Albums in range (non-deleted): event_date inside range, or created_at inside range if no event_date
    all_albums = (
        db.query(Album)
        .filter(Album.user_id == user.id, Album.deleted_at.is_(None))
        .all()
    )
    albums_in_range: list[Album] = []
    for a in all_albums:
        ref_d = a.event_date or local_date_for_dt(a.created_at, tz)
        if start_date <= ref_d <= end_date:
            albums_in_range.append(a)

    # Count media per album in one query
    album_media_counts: dict[uuid.UUID, int] = defaultdict(int)
    if albums_in_range:
        album_ids = [a.id for a in albums_in_range]
        rows = (
            db.query(AlbumMedia.album_id, AlbumMedia.media_id)
            .join(MediaItem, AlbumMedia.media_id == MediaItem.id)
            .filter(
                AlbumMedia.album_id.in_(album_ids),
                MediaItem.user_id == user.id,
                MediaItem.deleted_at.is_(None),
            )
            .all()
        )
        for aid, _ in rows:
            album_media_counts[aid] += 1

    # Aggregate stats, monthly buckets, daily activity, tags, moods
    total_photos = 0
    total_videos = 0
    favorite_memories = 0
    tag_counter: Counter[str] = Counter()
    tag_display: dict[str, str] = {}
    mood_counter: Counter[str] = Counter()
    day_counter: Counter[date] = Counter()

    month_buckets_map: dict[str, dict] = {}
    for yr, mo in _iter_months(start_date, end_date):
        mk = _month_key(yr, mo)
        month_buckets_map[mk] = {
            "month_key": mk,
            "label": _month_label(yr, mo, include_year=include_year_in_label),
            "photos_count": 0,
            "videos_count": 0,
            "journals_count": 0,
            "events_count": 0,
            "total_count": 0,
            "sample_media_id": None,
            "_sample_is_fav": False,
        }

    def _track_tags(tags: list[str] | None) -> None:
        for raw_tag in tags or []:
            t = str(raw_tag).strip()
            if not t:
                continue
            low = t.lower()
            tag_counter[low] += 1
            tag_display.setdefault(low, t)

    for m, local_d in media_in_range:
        mk = _month_key(local_d.year, local_d.month)
        b = month_buckets_map.get(mk)
        if m.media_type == "photo":
            total_photos += 1
            if b:
                b["photos_count"] += 1
        else:
            total_videos += 1
            if b:
                b["videos_count"] += 1
        if b:
            b["total_count"] += 1
            # Prefer a favorite photo/thumbnail as the monthly sample
            if b["sample_media_id"] is None or (m.is_favorite and not b["_sample_is_fav"]):
                if m.thumbnail_key or m.media_type == "photo":
                    b["sample_media_id"] = str(m.id)
                    b["_sample_is_fav"] = bool(m.is_favorite)
        if m.is_favorite:
            favorite_memories += 1
        day_counter[local_d] += 1
        _track_tags(m.tags)

    total_journal_words = 0
    for j in journals_in_range:
        mk = _month_key(j.entry_date.year, j.entry_date.month)
        if mk in month_buckets_map:
            month_buckets_map[mk]["journals_count"] += 1
            month_buckets_map[mk]["total_count"] += 1
        words = len([w for w in (j.content_text or "").split() if w.strip()])
        total_journal_words += words
        if j.is_favorite:
            favorite_memories += 1
        if j.mood and j.mood.strip():
            mood_counter[j.mood.strip().lower()] += 1
        day_counter[j.entry_date] += 1
        _track_tags(j.tags)

    milestone_rows: list[CalendarEvent] = []
    for ev in events_in_range:
        mk = _month_key(ev.event_date.year, ev.event_date.month)
        if mk in month_buckets_map:
            month_buckets_map[mk]["events_count"] += 1
            month_buckets_map[mk]["total_count"] += 1
        if ev.event_type in MILESTONE_TYPES:
            milestone_rows.append(ev)
        if ev.is_favorite:
            favorite_memories += 1
        day_counter[ev.event_date] += 1
        _track_tags(ev.tags)

    for a in albums_in_range:
        _track_tags(a.tags)
    for p in visited_places_rows:
        _track_tags(p.tags)

    total_memories = total_photos + total_videos + len(journals_in_range) + len(events_in_range)

    # Monthly highlights (strictly from real counts)
    monthly_list: list[dict] = []
    most_active_month_key: str | None = None
    most_active_month_label: str | None = None
    most_active_month_count = 0
    for b in month_buckets_map.values():
        if b["total_count"] > most_active_month_count:
            most_active_month_count = b["total_count"]
            most_active_month_key = b["month_key"]
            most_active_month_label = b["label"]
        monthly_list.append(
            {
                "month_key": b["month_key"],
                "label": b["label"],
                "photos_count": b["photos_count"],
                "videos_count": b["videos_count"],
                "journals_count": b["journals_count"],
                "events_count": b["events_count"],
                "total_count": b["total_count"],
                "sample_media_id": b["sample_media_id"],
            }
        )

    # Most active day
    most_active_day: str | None = None
    most_active_day_count = 0
    if day_counter:
        top_day, top_day_count = sorted(
            day_counter.items(), key=lambda kv: (-kv[1], kv[0])
        )[0]
        most_active_day = top_day.isoformat()
        most_active_day_count = top_day_count

    # Collage media selection (up to 9 favorite/recent photos & videos with visual preview)
    visual_media = [
        (m, d) for m, d in media_in_range if m.thumbnail_key or m.media_type == "photo"
    ]
    visual_media.sort(
        key=lambda pair: (
            1 if pair[0].is_favorite else 0,
            pair[1],
            ensure_utc(pair[0].created_at),
        ),
        reverse=True,
    )
    collage_media_ids = [
        {
            "id": str(m.id),
            "media_type": m.media_type,
            "caption": _short_text(m.caption or m.original_filename, 80),
            "taken_date": d.isoformat(),
            "location_label": m.location_label,
            "is_favorite": bool(m.is_favorite),
        }
        for m, d in visual_media[:9]
    ]

    # Top tags & moods
    top_tags = [
        {"tag": tag_display[k], "count": c}
        for k, c in tag_counter.most_common(12)
    ]
    top_moods = [
        {"tag": mood.capitalize(), "count": c}
        for mood, c in mood_counter.most_common(6)
    ]

    # Visited places (sorted favorites first, then visited_date desc)
    visited_places_rows.sort(
        key=lambda p: (
            1 if p.is_favorite else 0,
            p.visited_date or date.min,
            p.name.lower(),
        ),
        reverse=True,
    )
    visited_places = [
        {
            "id": str(p.id),
            "name": p.name,
            "address_label": p.address_label,
            "travel_collection": p.travel_collection,
            "visited_date": p.visited_date.isoformat() if p.visited_date else None,
            "has_visited": True,
            "is_favorite": bool(p.is_favorite),
        }
        for p in visited_places_rows[:12]
    ]

    # Favorite / top albums (prioritize favorite albums, then media count)
    albums_in_range.sort(
        key=lambda a: (
            1 if a.is_favorite else 0,
            album_media_counts.get(a.id, 0),
            a.event_date or date.min,
        ),
        reverse=True,
    )
    favorite_albums = [
        {
            "id": str(a.id),
            "title": a.title,
            "category": a.category,
            "event_date": a.event_date.isoformat() if a.event_date else None,
            "media_count": album_media_counts.get(a.id, 0),
            "is_favorite": bool(a.is_favorite),
        }
        for a in albums_in_range[:8]
    ]

    # Milestones
    milestone_rows.sort(key=lambda e: (1 if e.is_favorite else 0, e.event_date), reverse=True)
    milestones = [
        {
            "id": str(e.id),
            "title": e.title,
            "event_type": e.event_type,
            "event_date": e.event_date.isoformat(),
            "location_label": e.location_label,
        }
        for e in milestone_rows[:12]
    ]

    # Memorable moments (curated real highlights: favorites first across photos/videos/journals/events; NO raw HTML/private bodies)
    candidates: list[tuple[int, date, dict]] = []
    for m, d in media_in_range:
        candidates.append(
            (
                3 if m.is_favorite else 1,
                d,
                {
                    "id": str(m.id),
                    "moment_type": m.media_type,
                    "moment_date": d.isoformat(),
                    "title": _short_text(m.caption or m.original_filename, 80) or "Archived memory",
                    "subtitle": _short_text(m.description, 100),
                    "location_label": m.location_label,
                    "is_favorite": bool(m.is_favorite),
                    "_media_id": str(m.id) if (m.thumbnail_key or m.media_type == "photo") else None,
                },
            )
        )
    for j in journals_in_range:
        # Respect journal privacy: include only title, mood, date & word count — never dump private body text
        subtitle = f"{j.mood.capitalize()} · " if j.mood else ""
        words = len([w for w in (j.content_text or "").split() if w.strip()])
        subtitle += f"{words} word{'s' if words != 1 else ''}"
        candidates.append(
            (
                3 if j.is_favorite else 2,
                j.entry_date,
                {
                    "id": str(j.id),
                    "moment_type": "journal",
                    "moment_date": j.entry_date.isoformat(),
                    "title": _short_text(j.title, 90) or "Journal entry",
                    "subtitle": subtitle,
                    "location_label": j.location_label,
                    "is_favorite": bool(j.is_favorite),
                    "_media_id": None,
                },
            )
        )
    for ev in events_in_range:
        priority = 3 if (ev.is_favorite or ev.event_type in MILESTONE_TYPES) else 1
        candidates.append(
            (
                priority,
                ev.event_date,
                {
                    "id": str(ev.id),
                    "moment_type": "event",
                    "moment_date": ev.event_date.isoformat(),
                    "title": _short_text(ev.title, 90) or "Special date",
                    "subtitle": ev.event_type.replace("_", " ").capitalize(),
                    "location_label": ev.location_label,
                    "is_favorite": bool(ev.is_favorite),
                    "_media_id": None,
                },
            )
        )
    candidates.sort(key=lambda t: (t[0], t[1]), reverse=True)
    memorable_moments = [item for _, _, item in candidates[:12]]

    return {
        "stats": {
            "total_photos": total_photos,
            "total_videos": total_videos,
            "total_journals": len(journals_in_range),
            "total_journal_words": total_journal_words,
            "total_events": len(events_in_range),
            "total_milestones": len(milestone_rows),
            "total_albums": len(albums_in_range),
            "total_places_visited": len(visited_places_rows),
            "total_places_saved": len(saved_places_in_range),
            "total_memories": total_memories,
            "favorite_memories": favorite_memories,
            "active_days": len(day_counter),
        },
        "highlights": {
            "most_active_month_key": most_active_month_key,
            "most_active_month_label": most_active_month_label,
            "most_active_month_count": most_active_month_count,
            "most_active_day": most_active_day,
            "most_active_day_count": most_active_day_count,
        },
        "monthly_breakdown": monthly_list,
        "top_tags": top_tags,
        "visited_places": visited_places,
        "favorite_albums": favorite_albums,
        "milestones": milestones,
        "memorable_moments": memorable_moments,
        "collage_media_items": collage_media_ids,
        "top_moods": top_moods,
        "has_data": total_memories > 0 or len(albums_in_range) > 0 or len(saved_places_in_range) > 0,
        "timezone": str(tz),
    }


def _hydrate_payload(
    db: Session,
    owner_user_id: uuid.UUID,
    raw: dict,
    *,
    include_private_urls: bool,
) -> RecapPayload:
    """Convert stored snapshot JSON into a typed RecapPayload.

    When `include_private_urls` is False (public share links), NO signed URLs pointing to
    private user media or album covers are emitted.
    """
    media_lookup: dict[uuid.UUID, MediaItem] = {}
    album_lookup: dict[uuid.UUID, Album] = {}

    if include_private_urls:
        needed_media_ids: set[uuid.UUID] = set()
        for entry in raw.get("collage_media_items", []):
            try:
                needed_media_ids.add(uuid.UUID(entry["id"]))
            except (KeyError, ValueError):
                pass
        for b in raw.get("monthly_breakdown", []):
            if b.get("sample_media_id"):
                try:
                    needed_media_ids.add(uuid.UUID(b["sample_media_id"]))
                except ValueError:
                    pass
        for mom in raw.get("memorable_moments", []):
            if mom.get("_media_id"):
                try:
                    needed_media_ids.add(uuid.UUID(mom["_media_id"]))
                except ValueError:
                    pass

        if needed_media_ids:
            rows = (
                db.query(MediaItem)
                .filter(
                    MediaItem.user_id == owner_user_id,
                    MediaItem.id.in_(list(needed_media_ids)),
                    MediaItem.deleted_at.is_(None),
                )
                .all()
            )
            media_lookup = {m.id: m for m in rows}

        needed_album_ids: set[uuid.UUID] = set()
        for a in raw.get("favorite_albums", []):
            try:
                needed_album_ids.add(uuid.UUID(a["id"]))
            except (KeyError, ValueError):
                pass
        if needed_album_ids:
            album_rows = (
                db.query(Album)
                .filter(
                    Album.user_id == owner_user_id,
                    Album.id.in_(list(needed_album_ids)),
                    Album.deleted_at.is_(None),
                )
                .all()
            )
            album_lookup = {a.id: a for a in album_rows}

    def _signed_thumb(mid_str: str | None) -> str | None:
        if not include_private_urls or not mid_str:
            return None
        try:
            m = media_lookup.get(uuid.UUID(mid_str))
        except ValueError:
            return None
        if not m:
            return None
        variant = "thumbnail" if m.thumbnail_key else ("original" if m.media_type == "photo" else None)
        if not variant:
            return None
        return build_signed_media_url(m.id, m.user_id, variant)

    def _signed_preview(mid_str: str | None) -> str | None:
        if not include_private_urls or not mid_str:
            return None
        try:
            m = media_lookup.get(uuid.UUID(mid_str))
        except ValueError:
            return None
        if not m:
            return None
        variant = "preview" if m.preview_key else ("thumbnail" if m.thumbnail_key else "original")
        return build_signed_media_url(m.id, m.user_id, variant)

    monthly_buckets = [
        RecapMonthBucket(
            month_key=b["month_key"],
            label=b["label"],
            photos_count=b.get("photos_count", 0),
            videos_count=b.get("videos_count", 0),
            journals_count=b.get("journals_count", 0),
            events_count=b.get("events_count", 0),
            total_count=b.get("total_count", 0),
            sample_media_id=uuid.UUID(b["sample_media_id"]) if (include_private_urls and b.get("sample_media_id")) else None,
            sample_thumbnail_url=_signed_thumb(b.get("sample_media_id")),
        )
        for b in raw.get("monthly_breakdown", [])
    ]

    collage_media: list[RecapMediaPreview] = []
    if include_private_urls:
        for entry in raw.get("collage_media_items", []):
            mid_str = entry.get("id")
            if not mid_str:
                continue
            try:
                mid = uuid.UUID(mid_str)
            except ValueError:
                continue
            if mid not in media_lookup:
                continue
            taken_raw = entry.get("taken_date")
            collage_media.append(
                RecapMediaPreview(
                    id=mid,
                    media_type=entry["media_type"],
                    caption=entry.get("caption"),
                    taken_date=date.fromisoformat(taken_raw) if taken_raw else None,
                    location_label=entry.get("location_label"),
                    is_favorite=bool(entry.get("is_favorite", False)),
                    thumbnail_url=_signed_thumb(mid_str),
                    preview_url=_signed_preview(mid_str),
                )
            )

    favorite_albums: list[RecapAlbumSummary] = []
    for a in raw.get("favorite_albums", []):
        aid = uuid.UUID(a["id"])
        cover_url = None
        if include_private_urls and aid in album_lookup:
            _, cover_url = resolve_album_cover_url(db, album_lookup[aid])
        event_raw = a.get("event_date")
        favorite_albums.append(
            RecapAlbumSummary(
                id=aid,
                title=a["title"],
                category=a.get("category", "Personal"),
                event_date=date.fromisoformat(event_raw) if event_raw else None,
                media_count=a.get("media_count", 0),
                is_favorite=bool(a.get("is_favorite", False)),
                cover_url=cover_url,
            )
        )

    visited_places = [
        RecapPlaceSummary(
            id=uuid.UUID(p["id"]),
            name=p["name"],
            address_label=p.get("address_label"),
            travel_collection=p.get("travel_collection"),
            visited_date=date.fromisoformat(p["visited_date"]) if p.get("visited_date") else None,
            has_visited=bool(p.get("has_visited", True)),
            is_favorite=bool(p.get("is_favorite", False)),
        )
        for p in raw.get("visited_places", [])
    ]

    milestones = [
        RecapMilestoneSummary(
            id=uuid.UUID(e["id"]),
            title=e["title"],
            event_type=e["event_type"],
            event_date=date.fromisoformat(e["event_date"]),
            location_label=e.get("location_label"),
        )
        for e in raw.get("milestones", [])
    ]

    memorable_moments = [
        RecapMomentSummary(
            id=uuid.UUID(m["id"]),
            moment_type=m["moment_type"],
            moment_date=date.fromisoformat(m["moment_date"]),
            title=m["title"],
            subtitle=m.get("subtitle"),
            location_label=m.get("location_label"),
            is_favorite=bool(m.get("is_favorite", False)),
            thumbnail_url=_signed_thumb(m.get("_media_id")),
        )
        for m in raw.get("memorable_moments", [])
    ]

    hl_raw = raw.get("highlights", {})
    mad = hl_raw.get("most_active_day")
    highlights = RecapHighlightInfo(
        most_active_month_key=hl_raw.get("most_active_month_key"),
        most_active_month_label=hl_raw.get("most_active_month_label"),
        most_active_month_count=hl_raw.get("most_active_month_count", 0),
        most_active_day=date.fromisoformat(mad) if mad else None,
        most_active_day_count=hl_raw.get("most_active_day_count", 0),
    )

    return RecapPayload(
        stats=RecapStats(**raw.get("stats", {})),
        highlights=highlights,
        monthly_breakdown=monthly_buckets,
        top_tags=[RecapTagStat(**t) for t in raw.get("top_tags", [])],
        visited_places=visited_places,
        favorite_albums=favorite_albums,
        milestones=milestones,
        memorable_moments=memorable_moments,
        collage_media=collage_media,
        top_moods=[RecapTagStat(**m) for m in raw.get("top_moods", [])],
        has_data=bool(raw.get("has_data", False)),
        timezone=raw.get("timezone", "Asia/Manila"),
    )


def serialize_recap(db: Session, snap: RecapSnapshot) -> RecapResponse:
    now = utcnow()
    is_shared = bool(
        snap.share_token
        and (snap.share_expires_at is None or ensure_utc(snap.share_expires_at) > now)
    )
    share_url = f"/recap/shared/{snap.share_token}" if is_shared and snap.share_token else None
    period_type: RecapPeriodType = snap.period_type  # type: ignore[assignment]
    return RecapResponse(
        id=snap.id,
        period_type=period_type,
        title=snap.title,
        start_date=snap.start_date,
        end_date=snap.end_date,
        generated_at=ensure_utc(snap.generated_at),
        is_shared=is_shared,
        share_token=snap.share_token if is_shared else None,
        share_expires_at=ensure_utc(snap.share_expires_at) if (is_shared and snap.share_expires_at) else None,
        share_url=share_url,
        payload=_hydrate_payload(db, snap.user_id, snap.payload_json or {}, include_private_urls=True),
    )


def serialize_shared_recap(db: Session, snap: RecapSnapshot, owner: User) -> SharedRecapResponse:
    display_name = (
        (owner.profile.display_name if owner.profile and owner.profile.display_name else None)
        or (owner.profile.full_name if owner.profile and owner.profile.full_name else None)
        or "A KARMCHIVE member"
    )
    period_type: RecapPeriodType = snap.period_type  # type: ignore[assignment]
    return SharedRecapResponse(
        title=snap.title,
        period_type=period_type,
        start_date=snap.start_date,
        end_date=snap.end_date,
        generated_at=ensure_utc(snap.generated_at),
        owner_display_name=display_name,
        share_expires_at=ensure_utc(snap.share_expires_at) if snap.share_expires_at else None,
        payload=_hydrate_payload(db, snap.user_id, snap.payload_json or {}, include_private_urls=False),
    )
