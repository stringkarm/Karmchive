from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import ensure_utc, utcnow
from app.core.storage import get_storage_provider
from app.models.archive import Album, MediaItem
from app.models.memories import JournalEntry
from app.models.personal import DocumentItem
from app.models.user import User
from app.schemas.archive import TrashBulkActionRequest, TrashItemResponse, TrashListResponse
from app.schemas.auth import MessageResponse
from app.services.media_service import build_signed_media_url, delete_media_files
from app.services.user_service import log_activity

router = APIRouter(prefix="/trash", tags=["Trash & Recovery"])


def _days_remaining(deleted_at) -> int:
    retention = get_settings().TRASH_RETENTION_DAYS
    elapsed_days = (utcnow() - ensure_utc(deleted_at)).days
    return max(0, retention - elapsed_days)


@router.get("", response_model=TrashListResponse)
def list_trash(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TrashListResponse:
    items: list[TrashItemResponse] = []

    trashed_media = (
        db.query(MediaItem)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_not(None))
        .all()
    )
    for m in trashed_media:
        thumb_url = (
            build_signed_media_url(m.id, m.user_id, "thumbnail") if m.thumbnail_key else None
        )
        items.append(
            TrashItemResponse(
                id=m.id,
                item_type=m.media_type,  # type: ignore[arg-type]
                title=m.caption or m.original_filename,
                subtitle=m.original_filename,
                file_size_bytes=int(m.file_size_bytes) + int(m.thumbnail_size_bytes),
                thumbnail_url=thumb_url,
                deleted_at=m.deleted_at,  # type: ignore[arg-type]
                days_remaining=_days_remaining(m.deleted_at),
            )
        )

    trashed_albums = (
        db.query(Album)
        .filter(Album.user_id == user.id, Album.deleted_at.is_not(None))
        .all()
    )
    for a in trashed_albums:
        items.append(
            TrashItemResponse(
                id=a.id,
                item_type="album",
                title=a.title,
                subtitle=f"Album · {a.category} (media kept safely)",
                file_size_bytes=0,
                thumbnail_url=None,
                deleted_at=a.deleted_at,  # type: ignore[arg-type]
                days_remaining=_days_remaining(a.deleted_at),
            )
        )

    trashed_journals = (
        db.query(JournalEntry)
        .filter(JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_not(None))
        .all()
    )
    for j in trashed_journals:
        items.append(
            TrashItemResponse(
                id=j.id,
                item_type="journal",
                title=j.title,
                subtitle=f"Journal · {j.entry_date.isoformat()}",
                file_size_bytes=0,
                thumbnail_url=None,
                deleted_at=j.deleted_at,  # type: ignore[arg-type]
                days_remaining=_days_remaining(j.deleted_at),
            )
        )

    trashed_docs = (
        db.query(DocumentItem)
        .filter(DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_not(None))
        .all()
    )
    for d in trashed_docs:
        items.append(
            TrashItemResponse(
                id=d.id,
                item_type="document",
                title=d.title,
                subtitle=f"Document · {d.category}",
                file_size_bytes=int(d.file_size_bytes),
                thumbnail_url=None,
                deleted_at=d.deleted_at,  # type: ignore[arg-type]
                days_remaining=_days_remaining(d.deleted_at),
            )
        )

    items.sort(key=lambda x: ensure_utc(x.deleted_at).timestamp(), reverse=True)
    return TrashListResponse(
        items=items,
        total=len(items),
        retention_days=get_settings().TRASH_RETENTION_DAYS,
    )


@router.post("/restore", response_model=MessageResponse)
def restore_items(
    payload: TrashBulkActionRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    restored = 0
    for ref in payload.items:
        if ref.item_type in ("photo", "video"):
            item = (
                db.query(MediaItem)
                .filter(MediaItem.id == ref.id, MediaItem.user_id == user.id, MediaItem.deleted_at.is_not(None))
                .first()
            )
            if item:
                item.deleted_at = None
                restored += 1
        elif ref.item_type == "album":
            album = (
                db.query(Album)
                .filter(Album.id == ref.id, Album.user_id == user.id, Album.deleted_at.is_not(None))
                .first()
            )
            if album:
                album.deleted_at = None
                restored += 1
        elif ref.item_type == "journal":
            entry = (
                db.query(JournalEntry)
                .filter(JournalEntry.id == ref.id, JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_not(None))
                .first()
            )
            if entry:
                entry.deleted_at = None
                restored += 1
        elif ref.item_type == "document":
            doc = (
                db.query(DocumentItem)
                .filter(DocumentItem.id == ref.id, DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_not(None))
                .first()
            )
            if doc:
                doc.deleted_at = None
                restored += 1

    if restored:
        log_activity(
            db,
            user_id=user.id,
            action="trash.restored",
            entity_type="trash",
            summary=f"Restored {restored} item(s) from trash",
            ip_address=get_client_ip(request),
        )
    db.commit()
    return MessageResponse(message=f"Restored {restored} item(s) from trash.")


def _permanently_delete_media(db: Session, user: User, item: MediaItem) -> None:
    delete_media_files(item)
    reclaimed = int(item.file_size_bytes) + int(item.thumbnail_size_bytes)
    user.storage_used_bytes = max(0, int(user.storage_used_bytes) - reclaimed)
    db.delete(item)


@router.post("/permanent-delete", response_model=MessageResponse)
def permanent_delete_items(
    payload: TrashBulkActionRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    deleted = 0
    for ref in payload.items:
        if ref.item_type in ("photo", "video"):
            item = (
                db.query(MediaItem)
                .filter(MediaItem.id == ref.id, MediaItem.user_id == user.id, MediaItem.deleted_at.is_not(None))
                .first()
            )
            if item:
                _permanently_delete_media(db, user, item)
                deleted += 1
        elif ref.item_type == "album":
            album = (
                db.query(Album)
                .filter(Album.id == ref.id, Album.user_id == user.id, Album.deleted_at.is_not(None))
                .first()
            )
            if album:
                # Deleting an album permanently removes only album & album_media rows, NEVER MediaItem rows.
                db.delete(album)
                deleted += 1
        elif ref.item_type == "journal":
            entry = (
                db.query(JournalEntry)
                .filter(JournalEntry.id == ref.id, JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_not(None))
                .first()
            )
            if entry:
                db.delete(entry)
                deleted += 1
        elif ref.item_type == "document":
            doc = (
                db.query(DocumentItem)
                .filter(DocumentItem.id == ref.id, DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_not(None))
                .first()
            )
            if doc:
                try:
                    get_storage_provider().delete_object("originals", doc.storage_key)
                except Exception:
                    pass
                user.storage_used_bytes = max(0, int(user.storage_used_bytes) - int(doc.file_size_bytes))
                db.delete(doc)
                deleted += 1

    if deleted:
        log_activity(
            db,
            user_id=user.id,
            action="trash.permanently_deleted",
            entity_type="trash",
            summary=f"Permanently deleted {deleted} item(s)",
            ip_address=get_client_ip(request),
        )
    db.commit()
    return MessageResponse(message=f"Permanently deleted {deleted} item(s).")


@router.post("/empty", response_model=MessageResponse)
def empty_trash(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    trashed_media = (
        db.query(MediaItem)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_not(None))
        .all()
    )
    trashed_albums = (
        db.query(Album)
        .filter(Album.user_id == user.id, Album.deleted_at.is_not(None))
        .all()
    )
    trashed_journals = (
        db.query(JournalEntry)
        .filter(JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_not(None))
        .all()
    )
    trashed_docs = (
        db.query(DocumentItem)
        .filter(DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_not(None))
        .all()
    )
    total = len(trashed_media) + len(trashed_albums) + len(trashed_journals) + len(trashed_docs)
    for item in trashed_media:
        _permanently_delete_media(db, user, item)
    for album in trashed_albums:
        db.delete(album)
    for entry in trashed_journals:
        db.delete(entry)
    storage = get_storage_provider()
    for doc in trashed_docs:
        try:
            storage.delete_object("originals", doc.storage_key)
        except Exception:
            pass
        user.storage_used_bytes = max(0, int(user.storage_used_bytes) - int(doc.file_size_bytes))
        db.delete(doc)

    if total:
        log_activity(
            db,
            user_id=user.id,
            action="trash.emptied",
            entity_type="trash",
            summary=f"Emptied trash ({total} item(s) permanently deleted)",
            ip_address=get_client_ip(request),
        )
    db.commit()
    return MessageResponse(message=f"Trash emptied. Permanently deleted {total} item(s).")
