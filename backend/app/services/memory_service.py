import html
import re
from datetime import date, datetime
from html.parser import HTMLParser
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.orm import Session

from app.core.security import ensure_utc
from app.models.archive import MediaItem
from app.models.memories import CalendarEvent, JournalEntry, JournalMedia
from app.models.user import User
from app.schemas.memories import (
    CalendarEventResponse,
    JournalEntryResponse,
    OnThisDayResponse,
    OnThisDayYearGroup,
    UpcomingEventResponse,
)
from app.services.media_service import get_album_ids_map, serialize_media

ALLOWED_TAGS = {
    "p",
    "br",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "h1",
    "h2",
    "h3",
    "blockquote",
    "ul",
    "ol",
    "li",
    "hr",
    "div",
    "span",
}
VOID_TAGS = {"br", "hr"}
BLOCK_TAGS = {"p", "div", "h1", "h2", "h3", "blockquote", "li", "br", "hr"}
DROP_CONTENT_TAGS = {"script", "style", "noscript", "iframe", "object", "embed"}


class _SafeHTMLSanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.html_parts: list[str] = []
        self.text_parts: list[str] = []
        self._drop_depth = 0
        self._open_stack: list[str] = []

    def handle_starttag(self, tag: str, _attrs) -> None:
        tag = tag.lower()
        if tag in DROP_CONTENT_TAGS:
            self._drop_depth += 1
            return
        if self._drop_depth > 0:
            return
        if tag in ALLOWED_TAGS:
            if tag in VOID_TAGS:
                self.html_parts.append(f"<{tag}>")
                self.text_parts.append("\n")
            else:
                self.html_parts.append(f"<{tag}>")
                self._open_stack.append(tag)
                if tag in BLOCK_TAGS:
                    self.text_parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in DROP_CONTENT_TAGS:
            self._drop_depth = max(0, self._drop_depth - 1)
            return
        if self._drop_depth > 0:
            return
        if tag in ALLOWED_TAGS and tag not in VOID_TAGS and tag in self._open_stack:
            # Close cleanly up to matching tag.
            while self._open_stack:
                top = self._open_stack.pop()
                self.html_parts.append(f"</{top}>")
                if top in BLOCK_TAGS:
                    self.text_parts.append("\n")
                if top == tag:
                    break

    def handle_data(self, data: str) -> None:
        if self._drop_depth > 0:
            return
        self.html_parts.append(html.escape(data))
        self.text_parts.append(data)

    def get_result(self) -> tuple[str, str]:
        while self._open_stack:
            top = self._open_stack.pop()
            self.html_parts.append(f"</{top}>")
        clean_html = "".join(self.html_parts).strip()
        plain = "".join(self.text_parts)
        plain = re.sub(r"\n{3,}", "\n\n", plain)
        plain = re.sub(r"[ \t]+", " ", plain).strip()
        return clean_html, plain


def sanitize_journal_html(raw_html: str) -> tuple[str, str]:
    """Sanitize rich-text journal HTML using an explicit allow-list and extract plain text."""
    if not raw_html:
        return "", ""
    parser = _SafeHTMLSanitizer()
    parser.feed(raw_html)
    parser.close()
    return parser.get_result()


def get_user_tz(user: User) -> ZoneInfo:
    tz_name = (user.preferences.timezone if user.preferences else None) or "Asia/Manila"
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        return ZoneInfo("Asia/Manila")


def get_user_today(user: User) -> date:
    return datetime.now(get_user_tz(user)).date()


def local_date_for_dt(dt: datetime, tz: ZoneInfo) -> date:
    return ensure_utc(dt).astimezone(tz).date()


def safe_replace_year(d: date, year: int) -> date:
    """Clamp Feb 29 to Feb 28 on non-leap years."""
    try:
        return d.replace(year=year)
    except ValueError:
        return date(year, 2, 28)


def event_occurs_on_date(ev: CalendarEvent, target: date) -> bool:
    if ev.is_recurring_yearly:
        if target.year < ev.event_date.year:
            return False
        occ = safe_replace_year(ev.event_date, target.year)
        return occ == target
    if ev.end_date and ev.end_date >= ev.event_date:
        return ev.event_date <= target <= ev.end_date
    return ev.event_date == target


def serialize_event(ev: CalendarEvent) -> CalendarEventResponse:
    return CalendarEventResponse(
        id=ev.id,
        title=ev.title,
        description=ev.description,
        event_type=ev.event_type,  # type: ignore[arg-type]
        event_date=ev.event_date,
        end_date=ev.end_date,
        event_time=ev.event_time,
        is_all_day=bool(ev.is_all_day),
        is_recurring_yearly=bool(ev.is_recurring_yearly),
        location_label=ev.location_label,
        tags=list(ev.tags or []),
        color=ev.color or "walnut",
        is_favorite=bool(ev.is_favorite),
        created_at=ev.created_at,
        updated_at=ev.updated_at,
    )


def serialize_journal(db: Session, entry: JournalEntry) -> JournalEntryResponse:
    rows = (
        db.query(MediaItem)
        .join(JournalMedia, JournalMedia.media_id == MediaItem.id)
        .filter(
            JournalMedia.journal_id == entry.id,
            MediaItem.user_id == entry.user_id,
            MediaItem.deleted_at.is_(None),
        )
        .order_by(JournalMedia.position.asc())
        .all()
    )
    album_map = get_album_ids_map(db, [m.id for m in rows])
    words = len([w for w in (entry.content_text or "").split() if w.strip()])
    return JournalEntryResponse(
        id=entry.id,
        title=entry.title,
        content_html=entry.content_html or "",
        content_text=entry.content_text or "",
        word_count=words,
        entry_date=entry.entry_date,
        mood=entry.mood,
        prompt_used=entry.prompt_used,
        tags=list(entry.tags or []),
        location_label=entry.location_label,
        is_private=bool(entry.is_private),
        is_favorite=bool(entry.is_favorite),
        is_draft=bool(entry.is_draft),
        media=[serialize_media(m, album_ids=album_map.get(m.id, [])) for m in rows],
        created_at=entry.created_at,
        updated_at=entry.updated_at,
    )


def compute_upcoming_events(
    db: Session,
    user: User,
    horizon_days: int = 90,
    limit: int = 20,
) -> list[UpcomingEventResponse]:
    today = get_user_today(user)
    events = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()
    results: list[UpcomingEventResponse] = []

    for ev in events:
        if ev.is_recurring_yearly:
            occ = safe_replace_year(ev.event_date, today.year)
            if occ < today:
                occ = safe_replace_year(ev.event_date, today.year + 1)
            years_count = max(0, occ.year - ev.event_date.year)
        else:
            occ = ev.event_date
            years_count = None
            if occ < today:
                continue

        days_until = (occ - today).days
        if 0 <= days_until <= horizon_days:
            results.append(
                UpcomingEventResponse(
                    event=serialize_event(ev),
                    occurrence_date=occ,
                    days_until=days_until,
                    years_count=years_count,
                )
            )

    results.sort(key=lambda r: (r.days_until, r.event.title.lower()))
    return results[:limit]


def compute_on_this_day(db: Session, user: User, target_date: date) -> OnThisDayResponse:
    tz = get_user_tz(user)
    target_md = (target_date.month, target_date.day)
    buckets: dict[int, dict[str, list]] = {}

    def _bucket(yr: int) -> dict[str, list]:
        return buckets.setdefault(yr, {"photos": [], "videos": [], "journals": [], "events": []})

    # Photos & videos from previous years matching month/day in user's timezone.
    media_rows = (
        db.query(MediaItem)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .all()
    )
    matched_media = []
    for m in media_rows:
        local_d = local_date_for_dt(m.taken_at or m.created_at, tz)
        if local_d.year < target_date.year and (local_d.month, local_d.day) == target_md:
            matched_media.append((local_d.year, m))

    album_map = get_album_ids_map(db, [m.id for _, m in matched_media])
    for yr, m in matched_media:
        ser = serialize_media(m, album_ids=album_map.get(m.id, []))
        if m.media_type == "photo":
            _bucket(yr)["photos"].append(ser)
        else:
            _bucket(yr)["videos"].append(ser)

    # Journal entries from previous years matching month/day.
    journal_rows = (
        db.query(JournalEntry)
        .filter(
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
            JournalEntry.is_draft.is_(False),
        )
        .all()
    )
    for j in journal_rows:
        if j.entry_date.year < target_date.year and (j.entry_date.month, j.entry_date.day) == target_md:
            _bucket(j.entry_date.year)["journals"].append(serialize_journal(db, j))

    # Events from previous years matching month/day.
    event_rows = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()
    for ev in event_rows:
        if ev.event_date.year < target_date.year and (ev.event_date.month, ev.event_date.day) == target_md:
            _bucket(ev.event_date.year)["events"].append(serialize_event(ev))

    groups: list[OnThisDayYearGroup] = []
    total = 0
    for yr in sorted(buckets.keys(), reverse=True):
        b = buckets[yr]
        total += len(b["photos"]) + len(b["videos"]) + len(b["journals"]) + len(b["events"])
        groups.append(
            OnThisDayYearGroup(
                year=yr,
                years_ago=target_date.year - yr,
                photos=b["photos"],
                videos=b["videos"],
                journals=b["journals"],
                events=b["events"],
            )
        )

    return OnThisDayResponse(target_date=target_date, groups=groups, total_memories=total)
