import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import utcnow
from app.models.archive import MediaItem
from app.models.personal import FutureLetter, LetterMedia
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.personal import LetterCreateRequest, LetterResponse, LetterUpdateRequest
from app.services.media_service import get_album_ids_map, normalize_tags, serialize_media
from app.services.memory_service import get_user_today, sanitize_journal_html
from app.services.user_service import log_activity

router = APIRouter(prefix="/letters", tags=["Letters to Future Me"])


def _serialize_letter(db: Session, user: User, letter: FutureLetter, *, include_body_if_unlocked: bool = True) -> LetterResponse:
    today = get_user_today(user)
    is_locked = today < letter.unlock_date
    days_until = max(0, (letter.unlock_date - today).days)
    attachments_count = (
        db.query(LetterMedia.id)
        .join(MediaItem, LetterMedia.media_id == MediaItem.id)
        .filter(LetterMedia.letter_id == letter.id, MediaItem.deleted_at.is_(None))
        .count()
    )

    body_html = None
    body_text = None
    media_list = []
    if not is_locked and include_body_if_unlocked:
        body_html = letter.body_html
        body_text = letter.body_text
        media_rows = (
            db.query(MediaItem)
            .join(LetterMedia, LetterMedia.media_id == MediaItem.id)
            .filter(LetterMedia.letter_id == letter.id, MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
            .all()
        )
        album_map = get_album_ids_map(db, [m.id for m in media_rows])
        media_list = [serialize_media(m, album_ids=album_map.get(m.id, [])) for m in media_rows]

    return LetterResponse(
        id=letter.id,
        title=letter.title,
        unlock_date=letter.unlock_date,
        written_date=letter.written_date,
        opened_at=letter.opened_at,
        is_locked=is_locked,
        days_until_unlock=days_until,
        tags=list(letter.tags or []),
        is_favorite=bool(letter.is_favorite),
        attachments_count=attachments_count,
        body_html=body_html,
        body_text=body_text,
        media=media_list,
        created_at=letter.created_at,
        updated_at=letter.updated_at,
    )


@router.get("", response_model=list[LetterResponse])
def list_letters(
    status_filter: Literal["all", "locked", "unlocked"] = Query(default="all", alias="status"),
    q: str | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[LetterResponse]:
    today = get_user_today(user)
    rows = db.query(FutureLetter).filter(FutureLetter.user_id == user.id).all()
    if status_filter == "locked":
        rows = [l for l in rows if today < l.unlock_date]
    elif status_filter == "unlocked":
        rows = [l for l in rows if today >= l.unlock_date]
    if q and q.strip():
        term = q.strip().lower()
        rows = [
            l
            for l in rows
            if term in l.title.lower()
            or any(term in t.lower() for t in (l.tags or []))
            or (today >= l.unlock_date and term in (l.body_text or "").lower())
        ]
    rows.sort(key=lambda l: (l.unlock_date.toordinal(), l.title.lower()))
    return [_serialize_letter(db, user, l, include_body_if_unlocked=False) for l in rows]


@router.post("", response_model=LetterResponse, status_code=status.HTTP_201_CREATED)
def create_letter(
    payload: LetterCreateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LetterResponse:
    clean_html, plain_text = sanitize_journal_html(payload.body_html)
    today = get_user_today(user)
    letter = FutureLetter(
        user_id=user.id,
        title=payload.title.strip()[:240],
        body_html=clean_html,
        body_text=plain_text,
        unlock_date=payload.unlock_date,
        written_date=today,
        tags=normalize_tags(payload.tags),
        is_favorite=payload.is_favorite,
    )
    db.add(letter)
    db.flush()

    if payload.media_ids:
        valid = {
            r[0]
            for r in db.query(MediaItem.id)
            .filter(MediaItem.user_id == user.id, MediaItem.id.in_(payload.media_ids), MediaItem.deleted_at.is_(None))
            .all()
        }
        for mid in valid:
            db.add(LetterMedia(letter_id=letter.id, media_id=mid))

    log_activity(
        db,
        user_id=user.id,
        action="letter.created",
        entity_type="letter",
        entity_id=str(letter.id),
        summary=f"Sealed letter “{letter.title}” until {letter.unlock_date.isoformat()}",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(letter)
    return _serialize_letter(db, user, letter, include_body_if_unlocked=True)


@router.get("/{letter_id}", response_model=LetterResponse)
def read_letter(
    letter_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LetterResponse:
    letter = db.query(FutureLetter).filter(FutureLetter.id == letter_id, FutureLetter.user_id == user.id).first()
    if letter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Letter not found.")

    today = get_user_today(user)
    if today >= letter.unlock_date and letter.opened_at is None:
        letter.opened_at = utcnow()
        db.commit()
        db.refresh(letter)

    return _serialize_letter(db, user, letter, include_body_if_unlocked=True)


@router.patch("/{letter_id}", response_model=LetterResponse)
def update_letter_meta(
    letter_id: uuid.UUID,
    payload: LetterUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LetterResponse:
    letter = db.query(FutureLetter).filter(FutureLetter.id == letter_id, FutureLetter.user_id == user.id).first()
    if letter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Letter not found.")
    data = payload.model_dump(exclude_unset=True)
    if "title" in data and data["title"]:
        letter.title = data["title"].strip()[:240]
    if "tags" in data:
        letter.tags = normalize_tags(data["tags"])
    if "is_favorite" in data and data["is_favorite"] is not None:
        letter.is_favorite = bool(data["is_favorite"])
    letter.updated_at = utcnow()
    db.commit()
    db.refresh(letter)
    return _serialize_letter(db, user, letter, include_body_if_unlocked=False)


@router.delete("/{letter_id}", response_model=MessageResponse)
def delete_letter(
    letter_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    letter = db.query(FutureLetter).filter(FutureLetter.id == letter_id, FutureLetter.user_id == user.id).first()
    if letter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Letter not found.")
    db.delete(letter)
    db.commit()
    return MessageResponse(message="Letter deleted.")
