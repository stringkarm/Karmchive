import uuid
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import ensure_utc, utcnow
from app.models.archive import MediaItem
from app.models.memories import JOURNAL_PROMPTS, JournalEntry, JournalMedia
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.memories import (
    JournalCreateRequest,
    JournalEntryResponse,
    JournalListResponse,
    JournalUpdateRequest,
)
from app.services.media_service import normalize_tags
from app.services.memory_service import get_user_today, sanitize_journal_html, serialize_journal
from app.services.user_service import log_activity

router = APIRouter(prefix="/journals", tags=["Personal Journal"])


def _sync_journal_media(db: Session, user_id: uuid.UUID, journal_id: uuid.UUID, media_ids: list[uuid.UUID]) -> None:
    db.query(JournalMedia).filter(JournalMedia.journal_id == journal_id).delete()
    if not media_ids:
        return
    valid_ids = {
        row[0]
        for row in db.query(MediaItem.id)
        .filter(
            MediaItem.user_id == user_id,
            MediaItem.id.in_(media_ids),
            MediaItem.deleted_at.is_(None),
        )
        .all()
    }
    seen: set[uuid.UUID] = set()
    pos = 0
    for mid in media_ids:
        if mid in valid_ids and mid not in seen:
            db.add(JournalMedia(journal_id=journal_id, media_id=mid, position=pos))
            seen.add(mid)
            pos += 1


@router.get("/prompts", response_model=list[str])
def get_journal_prompts() -> list[str]:
    return JOURNAL_PROMPTS


@router.get("", response_model=JournalListResponse)
def list_journals(
    q: str | None = Query(default=None),
    mood: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    favorite: bool | None = Query(default=None),
    is_private: bool | None = Query(default=None),
    is_draft: bool | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    sort: Literal["date_desc", "date_asc", "updated_desc", "title_asc"] = Query(default="date_desc"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> JournalListResponse:
    all_rows = (
        db.query(JournalEntry)
        .filter(JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_(None))
        .all()
    )

    tag_map: dict[str, str] = {}
    moods_summary: dict[str, int] = {}
    for row in all_rows:
        for t in row.tags or []:
            tag_map.setdefault(t.lower(), t)
        if row.mood:
            moods_summary[row.mood] = moods_summary.get(row.mood, 0) + 1

    filtered = list(all_rows)
    if mood and mood.strip():
        needle = mood.strip().lower()
        filtered = [j for j in filtered if (j.mood or "").lower() == needle]
    if tag and tag.strip():
        needle = tag.strip().lower()
        filtered = [j for j in filtered if any(t.lower() == needle for t in (j.tags or []))]
    if favorite is not None:
        filtered = [j for j in filtered if bool(j.is_favorite) == favorite]
    if is_private is not None:
        filtered = [j for j in filtered if bool(j.is_private) == is_private]
    if is_draft is not None:
        filtered = [j for j in filtered if bool(j.is_draft) == is_draft]
    if date_from is not None:
        filtered = [j for j in filtered if j.entry_date >= date_from]
    if date_to is not None:
        filtered = [j for j in filtered if j.entry_date <= date_to]
    if q and q.strip():
        term = q.strip().lower()
        filtered = [
            j
            for j in filtered
            if term in (j.title or "").lower()
            or term in (j.content_text or "").lower()
            or term in (j.location_label or "").lower()
            or term in (j.prompt_used or "").lower()
            or any(term in t.lower() for t in (j.tags or []))
        ]

    if sort == "date_desc":
        filtered.sort(key=lambda j: (j.entry_date.toordinal(), ensure_utc(j.updated_at).timestamp()), reverse=True)
    elif sort == "date_asc":
        filtered.sort(key=lambda j: (j.entry_date.toordinal(), ensure_utc(j.created_at).timestamp()))
    elif sort == "updated_desc":
        filtered.sort(key=lambda j: ensure_utc(j.updated_at).timestamp(), reverse=True)
    elif sort == "title_asc":
        filtered.sort(key=lambda j: (j.title or "").lower())

    total = len(filtered)
    page = filtered[offset : offset + limit]
    return JournalListResponse(
        items=[serialize_journal(db, j) for j in page],
        total=total,
        available_tags=sorted(tag_map.values(), key=lambda x: x.lower()),
        moods_summary=moods_summary,
    )


@router.post("", response_model=JournalEntryResponse, status_code=status.HTTP_201_CREATED)
def create_journal(
    payload: JournalCreateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> JournalEntryResponse:
    clean_html, plain_text = sanitize_journal_html(payload.content_html)
    title = payload.title.strip() or "Untitled Entry"
    entry = JournalEntry(
        user_id=user.id,
        title=title[:240],
        content_html=clean_html,
        content_text=plain_text,
        entry_date=payload.entry_date or get_user_today(user),
        mood=(payload.mood.strip()[:32] if payload.mood and payload.mood.strip() else None),
        prompt_used=(payload.prompt_used.strip()[:200] if payload.prompt_used and payload.prompt_used.strip() else None),
        tags=normalize_tags(payload.tags),
        location_label=(payload.location_label.strip()[:200] if payload.location_label and payload.location_label.strip() else None),
        is_private=payload.is_private,
        is_favorite=payload.is_favorite,
        is_draft=payload.is_draft,
    )
    db.add(entry)
    db.flush()

    if payload.media_ids:
        _sync_journal_media(db, user.id, entry.id, payload.media_ids)

    if not payload.is_draft:
        log_activity(
            db,
            user_id=user.id,
            action="journal.created",
            entity_type="journal",
            entity_id=str(entry.id),
            summary=f"Wrote journal entry “{entry.title}”",
            ip_address=get_client_ip(request),
        )
    db.commit()
    db.refresh(entry)
    return serialize_journal(db, entry)


@router.get("/{journal_id}", response_model=JournalEntryResponse)
def get_journal(
    journal_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> JournalEntryResponse:
    entry = (
        db.query(JournalEntry)
        .filter(
            JournalEntry.id == journal_id,
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
        )
        .first()
    )
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Journal entry not found.")
    return serialize_journal(db, entry)


@router.patch("/{journal_id}", response_model=JournalEntryResponse)
def update_journal(
    journal_id: uuid.UUID,
    payload: JournalUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> JournalEntryResponse:
    entry = (
        db.query(JournalEntry)
        .filter(
            JournalEntry.id == journal_id,
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
        )
        .first()
    )
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Journal entry not found.")

    data = payload.model_dump(exclude_unset=True)
    if "title" in data:
        entry.title = (data["title"] or "").strip()[:240] or "Untitled Entry"
    if "content_html" in data:
        clean_html, plain_text = sanitize_journal_html(data["content_html"] or "")
        entry.content_html = clean_html
        entry.content_text = plain_text
    if "entry_date" in data and data["entry_date"] is not None:
        entry.entry_date = data["entry_date"]
    if "mood" in data:
        entry.mood = data["mood"].strip()[:32] if data["mood"] and data["mood"].strip() else None
    if "prompt_used" in data:
        entry.prompt_used = (
            data["prompt_used"].strip()[:200] if data["prompt_used"] and data["prompt_used"].strip() else None
        )
    if "tags" in data:
        entry.tags = normalize_tags(data["tags"])
    if "location_label" in data:
        entry.location_label = (
            data["location_label"].strip()[:200] if data["location_label"] and data["location_label"].strip() else None
        )
    if "is_private" in data and data["is_private"] is not None:
        entry.is_private = bool(data["is_private"])
    if "is_favorite" in data and data["is_favorite"] is not None:
        entry.is_favorite = bool(data["is_favorite"])
    if "is_draft" in data and data["is_draft"] is not None:
        entry.is_draft = bool(data["is_draft"])
    if "media_ids" in data and data["media_ids"] is not None:
        _sync_journal_media(db, user.id, entry.id, data["media_ids"])

    entry.updated_at = utcnow()
    db.commit()
    db.refresh(entry)
    return serialize_journal(db, entry)


@router.delete("/{journal_id}", response_model=MessageResponse)
def trash_journal(
    journal_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    entry = (
        db.query(JournalEntry)
        .filter(
            JournalEntry.id == journal_id,
            JournalEntry.user_id == user.id,
            JournalEntry.deleted_at.is_(None),
        )
        .first()
    )
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Journal entry not found.")

    entry.deleted_at = utcnow()
    log_activity(
        db,
        user_id=user.id,
        action="journal.trashed",
        entity_type="journal",
        entity_id=str(entry.id),
        summary=f"Moved journal entry “{entry.title}” to trash",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Journal entry moved to trash. You can restore it within 30 days.")
