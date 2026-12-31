from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.security import ensure_utc
from app.models.archive import Album, MediaItem
from app.models.memories import CalendarEvent, JournalEntry
from app.models.personal import DocumentItem, Person, SavedPlace
from app.models.user import User
from app.api.v1.documents import serialize_document
from app.api.v1.people import _serialize_person
from app.api.v1.places import _serialize_place
from app.schemas.archive import SearchResponse
from app.services.media_service import get_album_ids_map, serialize_album, serialize_media
from app.services.memory_service import serialize_event, serialize_journal

router = APIRouter(prefix="/search", tags=["Global Search"])


@router.get("", response_model=SearchResponse)
def global_search(
    q: str = Query(default=""),
    category: Literal["all", "photo", "video", "album", "journal", "event", "person", "place", "document"] = Query(default="all"),
    tag: str | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    sort: Literal["recent", "oldest", "name"] = Query(default="recent"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SearchResponse:
    """Search across the authenticated user's archive. Never searches Private Vault contents."""
    term = q.strip().lower()
    tag_filter = tag.strip().lower() if tag and tag.strip() else None

    all_media = (
        db.query(MediaItem)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .all()
    )
    all_albums = (
        db.query(Album)
        .filter(Album.user_id == user.id, Album.deleted_at.is_(None))
        .all()
    )
    all_journals = (
        db.query(JournalEntry)
        .filter(JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_(None))
        .all()
    )
    all_events = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()

    tag_map: dict[str, str] = {}
    for m in all_media:
        for t in m.tags or []:
            tag_map.setdefault(t.lower(), t)
    for a in all_albums:
        for t in a.tags or []:
            tag_map.setdefault(t.lower(), t)
    for j in all_journals:
        for t in j.tags or []:
            tag_map.setdefault(t.lower(), t)
    for ev in all_events:
        for t in ev.tags or []:
            tag_map.setdefault(t.lower(), t)
    available_tags = sorted(tag_map.values(), key=lambda x: x.lower())

    matched_media: list[MediaItem] = []
    if category in ("all", "photo", "video"):
        for m in all_media:
            if category in ("photo", "video") and m.media_type != category:
                continue
            ref_date = ensure_utc(m.taken_at or m.created_at).date()
            if date_from and ref_date < date_from:
                continue
            if date_to and ref_date > date_to:
                continue
            if tag_filter and not any(t.lower() == tag_filter for t in (m.tags or [])):
                continue
            if term and not (
                term in (m.original_filename or "").lower()
                or term in (m.caption or "").lower()
                or term in (m.description or "").lower()
                or term in (m.location_label or "").lower()
                or any(term in t.lower() for t in (m.tags or []))
            ):
                continue
            matched_media.append(m)

    matched_albums: list[Album] = []
    if category in ("all", "album"):
        for a in all_albums:
            ref_date = a.event_date or ensure_utc(a.created_at).date()
            if date_from and ref_date < date_from:
                continue
            if date_to and ref_date > date_to:
                continue
            if tag_filter and not any(t.lower() == tag_filter for t in (a.tags or [])):
                continue
            if term and not (
                term in a.title.lower()
                or term in (a.description or "").lower()
                or term in (a.category or "").lower()
                or term in (a.location_label or "").lower()
                or any(term in t.lower() for t in (a.tags or []))
            ):
                continue
            matched_albums.append(a)

    matched_journals: list[JournalEntry] = []
    if category in ("all", "journal"):
        for j in all_journals:
            if date_from and j.entry_date < date_from:
                continue
            if date_to and j.entry_date > date_to:
                continue
            if tag_filter and not any(t.lower() == tag_filter for t in (j.tags or [])):
                continue
            if term and not (
                term in (j.title or "").lower()
                or term in (j.content_text or "").lower()
                or term in (j.location_label or "").lower()
                or any(term in t.lower() for t in (j.tags or []))
            ):
                continue
            matched_journals.append(j)

    matched_events: list[CalendarEvent] = []
    if category in ("all", "event"):
        for ev in all_events:
            if date_from and ev.event_date < date_from:
                continue
            if date_to and ev.event_date > date_to:
                continue
            if tag_filter and not any(t.lower() == tag_filter for t in (ev.tags or [])):
                continue
            if term and not (
                term in ev.title.lower()
                or term in (ev.description or "").lower()
                or term in (ev.location_label or "").lower()
                or any(term in t.lower() for t in (ev.tags or []))
            ):
                continue
            matched_events.append(ev)

    if sort == "recent":
        matched_media.sort(key=lambda m: ensure_utc(m.taken_at or m.created_at).timestamp(), reverse=True)
        matched_albums.sort(key=lambda a: ensure_utc(a.updated_at).timestamp(), reverse=True)
        matched_journals.sort(key=lambda j: j.entry_date.toordinal(), reverse=True)
        matched_events.sort(key=lambda e: e.event_date.toordinal(), reverse=True)
    elif sort == "oldest":
        matched_media.sort(key=lambda m: ensure_utc(m.taken_at or m.created_at).timestamp())
        matched_albums.sort(key=lambda a: ensure_utc(a.created_at).timestamp())
        matched_journals.sort(key=lambda j: j.entry_date.toordinal())
        matched_events.sort(key=lambda e: e.event_date.toordinal())
    elif sort == "name":
        matched_media.sort(key=lambda m: (m.caption or m.original_filename).lower())
        matched_albums.sort(key=lambda a: a.title.lower())
        matched_journals.sort(key=lambda j: j.title.lower())
        matched_events.sort(key=lambda e: e.title.lower())

    album_map = get_album_ids_map(db, [m.id for m in matched_media])
    media_resp = [serialize_media(m, album_ids=album_map.get(m.id, [])) for m in matched_media[:50]]
    album_resp = [serialize_album(db, a) for a in matched_albums[:30]]
    matched_people = []
    if category in ("all", "person"):
        for p in db.query(Person).filter(Person.user_id == user.id).all():
            if tag_filter and not any(t.lower() == tag_filter for t in (p.tags or [])):
                continue
            if term and not (
                term in p.name.lower()
                or term in (p.relationship_label or "").lower()
                or term in (p.notes or "").lower()
                or any(term in t.lower() for t in (p.tags or []))
            ):
                continue
            matched_people.append(p)

    matched_places = []
    if category in ("all", "place"):
        for pl in db.query(SavedPlace).filter(SavedPlace.user_id == user.id).all():
            if tag_filter and not any(t.lower() == tag_filter for t in (pl.tags or [])):
                continue
            if term and not (
                term in pl.name.lower()
                or term in (pl.address_label or "").lower()
                or term in (pl.description or "").lower()
                or term in (pl.travel_collection or "").lower()
                or any(term in t.lower() for t in (pl.tags or []))
            ):
                continue
            matched_places.append(pl)

    matched_docs = []
    if category in ("all", "document"):
        for d in db.query(DocumentItem).filter(DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_(None)).all():
            if tag_filter and not any(t.lower() == tag_filter for t in (d.tags or [])):
                continue
            if term and not (
                term in d.title.lower()
                or term in d.original_filename.lower()
                or term in (d.category or "").lower()
                or term in (d.description or "").lower()
                or any(term in t.lower() for t in (d.tags or []))
            ):
                continue
            matched_docs.append(d)

    journal_resp = [serialize_journal(db, j).model_dump(mode="json") for j in matched_journals[:30]]
    event_resp = [serialize_event(ev).model_dump(mode="json") for ev in matched_events[:30]]
    people_resp = [_serialize_person(db, p).model_dump(mode="json") for p in matched_people[:20]]
    places_resp = [_serialize_place(db, pl).model_dump(mode="json") for pl in matched_places[:20]]
    docs_resp = [serialize_document(d).model_dump(mode="json") for d in matched_docs[:20]]

    return SearchResponse(
        query=q,
        media=media_resp,
        albums=album_resp,
        journals=journal_resp,
        events=event_resp,
        people=people_resp,
        places=places_resp,
        documents=docs_resp,
        total=(
            len(matched_media)
            + len(matched_albums)
            + len(matched_journals)
            + len(matched_events)
            + len(matched_people)
            + len(matched_places)
            + len(matched_docs)
        ),
        available_tags=available_tags,
    )
