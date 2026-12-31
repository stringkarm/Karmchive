import io
import logging
import os
import uuid
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Literal

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.api.deps import bearer_scheme, get_client_ip, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import decode_token, ensure_utc, utcnow, verify_media_signature
from app.core.storage import VercelBlobStorageProvider, get_storage_provider
from app.models.archive import Album, AlbumMedia, MediaItem
from app.models.user import User, UserSession
from app.schemas.archive import (
    BulkFavoriteRequest,
    BulkMediaIdsRequest,
    DirectUploadInitRequest,
    DirectUploadInitResponse,
    DuplicateCheckRequest,
    DuplicateCheckResponse,
    DuplicateMatch,
    MediaItemResponse,
    MediaListResponse,
    UpdateMediaRequest,
)
from app.schemas.auth import MessageResponse
from app.services.media_service import (
    build_poster_thumbnail,
    build_signed_media_url,
    create_blob_upload_grant,
    delete_media_files,
    get_album_ids_map,
    inspect_and_prepare_media,
    normalize_tags,
    resolve_upload_extension_and_type,
    serialize_media,
)
from app.services.user_service import log_activity

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/media", tags=["Media Archive"])


def _parse_iso_datetime(value: str | None) -> datetime | None:
    if not value or not value.strip():
        return None
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(raw)
        return ensure_utc(dt)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid date/time value: {value}",
        )


@router.post("/check-duplicates", response_model=DuplicateCheckResponse)
def check_duplicates(
    payload: DuplicateCheckRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DuplicateCheckResponse:
    active_items = (
        db.query(MediaItem)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .order_by(MediaItem.created_at.desc())
        .all()
    )
    index_map: dict[tuple[str, int], MediaItem] = {}
    for row in active_items:
        key = ((row.original_filename or "").strip().lower(), int(row.file_size_bytes))
        index_map.setdefault(key, row)

    matches: list[DuplicateMatch] = []
    for idx, candidate in enumerate(payload.files):
        key = (candidate.filename.strip().lower(), int(candidate.file_size_bytes))
        hit = index_map.get(key)
        if hit is not None:
            thumb_url = (
                build_signed_media_url(hit.id, hit.user_id, "thumbnail")
                if (hit.thumbnail_key or hit.media_type == "photo")
                else None
            )
            matches.append(
                DuplicateMatch(
                    index=idx,
                    existing_id=hit.id,
                    original_filename=hit.original_filename,
                    file_size_bytes=int(hit.file_size_bytes),
                    media_type=hit.media_type,  # type: ignore[arg-type]
                    thumbnail_url=thumb_url,
                    taken_at=hit.taken_at,
                )
            )
    return DuplicateCheckResponse(duplicates=matches)


@router.post("/upload", response_model=MediaItemResponse, status_code=status.HTTP_201_CREATED)
async def upload_media(
    request: Request,
    file: UploadFile = File(...),
    poster: UploadFile | None = File(default=None),
    album_id: uuid.UUID | None = Form(default=None),
    replace_media_id: uuid.UUID | None = Form(default=None),
    caption: str | None = Form(default=None),
    description: str | None = Form(default=None),
    tags: str | None = Form(default=None),
    taken_at: str | None = Form(default=None),
    location_label: str | None = Form(default=None),
    is_favorite: bool = Form(default=False),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MediaItemResponse:
    replace_target: MediaItem | None = None
    if replace_media_id is not None:
        replace_target = (
            db.query(MediaItem)
            .filter(
                MediaItem.id == replace_media_id,
                MediaItem.user_id == user.id,
                MediaItem.deleted_at.is_(None),
            )
            .first()
        )
        if replace_target is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Item to replace was not found.",
            )

    target_album: Album | None = None
    if album_id is not None:
        target_album = (
            db.query(Album)
            .filter(Album.id == album_id, Album.user_id == user.id, Album.deleted_at.is_(None))
            .first()
        )
        if target_album is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target album not found.")

    raw_bytes = await file.read()
    poster_bytes = await poster.read() if poster is not None else None

    prepared = inspect_and_prepare_media(
        filename=file.filename or "upload",
        raw_bytes=raw_bytes,
        poster_bytes=poster_bytes,
    )

    thumb_bytes: bytes | None = prepared["thumb_bytes"]
    preview_bytes: bytes | None = prepared["preview_bytes"]
    orig_size = len(raw_bytes)
    thumb_total_size = (len(thumb_bytes) if thumb_bytes else 0) + (len(preview_bytes) if preview_bytes else 0)
    total_delta = orig_size + thumb_total_size
    reclaimed = (
        int(replace_target.file_size_bytes) + int(replace_target.thumbnail_size_bytes)
        if replace_target is not None
        else 0
    )

    if int(user.storage_used_bytes) - reclaimed + total_delta > int(user.storage_quota_bytes):
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Storage quota exceeded. Delete unused items or free space before uploading.",
        )

    parsed_taken_at = _parse_iso_datetime(taken_at) or prepared["exif_taken_at"] or utcnow()
    storage = get_storage_provider()
    suffix = f"_{uuid.uuid4().hex[:6]}" if replace_target is not None else ""
    media_id = replace_target.id if replace_target is not None else uuid.uuid4()

    storage_key = f"{user.id}/media/{media_id}{suffix}.{prepared['ext']}"
    thumb_key: str | None = None
    preview_key: str | None = None

    # Save exact untouched original bytes.
    storage.put_object("originals", storage_key, raw_bytes, prepared["mime_type"])
    try:
        if thumb_bytes:
            thumb_key = f"{user.id}/media/{media_id}{suffix}_thumb.webp"
            storage.put_object("thumbnails", thumb_key, thumb_bytes, "image/webp")
        if preview_bytes:
            preview_key = f"{user.id}/media/{media_id}{suffix}_preview.webp"
            storage.put_object("thumbnails", preview_key, preview_bytes, "image/webp")
    except Exception:
        storage.delete_object("originals", storage_key)
        if thumb_key:
            storage.delete_object("thumbnails", thumb_key)
        if preview_key:
            storage.delete_object("thumbnails", preview_key)
        raise

    if replace_target is not None:
        delete_media_files(replace_target)
        replace_target.media_type = prepared["media_type"]
        replace_target.original_filename = prepared["original_filename"]
        replace_target.mime_type = prepared["mime_type"]
        replace_target.file_size_bytes = orig_size
        replace_target.thumbnail_size_bytes = thumb_total_size
        replace_target.storage_key = storage_key
        replace_target.thumbnail_key = thumb_key
        replace_target.preview_key = preview_key
        replace_target.width = prepared["width"]
        replace_target.height = prepared["height"]
        if caption is not None:
            replace_target.caption = caption.strip()[:300] or None
        if description is not None:
            replace_target.description = description.strip()[:4000] or None
        if tags is not None:
            replace_target.tags = normalize_tags(tags)
        if taken_at or prepared["exif_taken_at"]:
            replace_target.taken_at = parsed_taken_at
        if location_label is not None:
            replace_target.location_label = location_label.strip()[:200] or None
        user.storage_used_bytes = max(0, int(user.storage_used_bytes) - reclaimed + total_delta)
        log_activity(
            db,
            user_id=user.id,
            action="media.replaced",
            entity_type=replace_target.media_type,
            entity_id=str(replace_target.id),
            summary=f"Replaced {replace_target.media_type} {replace_target.original_filename}",
            ip_address=get_client_ip(request),
        )
        db.commit()
        db.refresh(replace_target)
        album_map = get_album_ids_map(db, [replace_target.id])
        return serialize_media(replace_target, album_ids=album_map.get(replace_target.id, []))

    item = MediaItem(
        id=media_id,
        user_id=user.id,
        media_type=prepared["media_type"],
        original_filename=prepared["original_filename"],
        mime_type=prepared["mime_type"],
        file_size_bytes=orig_size,
        thumbnail_size_bytes=thumb_total_size,
        storage_key=storage_key,
        thumbnail_key=thumb_key,
        preview_key=preview_key,
        width=prepared["width"],
        height=prepared["height"],
        caption=(caption.strip()[:300] if caption and caption.strip() else None),
        description=(description.strip()[:4000] if description and description.strip() else None),
        tags=normalize_tags(tags),
        taken_at=parsed_taken_at,
        location_label=(location_label.strip()[:200] if location_label and location_label.strip() else None),
        is_favorite=bool(is_favorite),
    )
    db.add(item)
    user.storage_used_bytes = int(user.storage_used_bytes) + total_delta

    album_ids: list[uuid.UUID] = []
    if target_album is not None:
        db.flush()
        max_pos = (
            db.query(AlbumMedia.position)
            .filter(AlbumMedia.album_id == target_album.id)
            .order_by(AlbumMedia.position.desc())
            .first()
        )
        next_pos = (max_pos[0] + 1) if max_pos else 0
        db.add(AlbumMedia(album_id=target_album.id, media_id=item.id, position=next_pos))
        album_ids.append(target_album.id)

    log_activity(
        db,
        user_id=user.id,
        action="media.uploaded",
        entity_type=item.media_type,
        entity_id=str(item.id),
        summary=f"Uploaded {item.media_type} {item.original_filename}",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(item)
    return serialize_media(item, album_ids=album_ids)


@router.post("/direct/init", response_model=DirectUploadInitResponse)
def init_direct_upload(
    payload: DirectUploadInitRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DirectUploadInitResponse:
    settings = get_settings()

    if payload.album_id is not None:
        album = (
            db.query(Album)
            .filter(Album.id == payload.album_id, Album.user_id == user.id, Album.deleted_at.is_(None))
            .first()
        )
        if album is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target album not found.")

    ext, media_type, resolved_mime = resolve_upload_extension_and_type(
        payload.filename,
        payload.mime_type,
    )
    max_allowed = (
        settings.MAX_VIDEO_SIZE_BYTES if media_type == "video" else settings.MAX_PHOTO_SIZE_BYTES
    )
    if payload.file_size_bytes > max_allowed:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"{media_type.capitalize()} exceeds maximum size of {max_allowed // (1024 * 1024)} MB.",
        )
    reclaimed = 0
    if payload.replace_media_id is not None:
        replace_item = (
            db.query(MediaItem)
            .filter(
                MediaItem.id == payload.replace_media_id,
                MediaItem.user_id == user.id,
                MediaItem.deleted_at.is_(None),
            )
            .first()
        )
        if replace_item is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item to replace was not found.")
        reclaimed = int(replace_item.file_size_bytes) + int(replace_item.thumbnail_size_bytes)

    if int(user.storage_used_bytes) - reclaimed + payload.file_size_bytes > int(user.storage_quota_bytes):
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Storage quota exceeded. Delete unused items or free space before uploading.",
        )

    storage = get_storage_provider()
    can_direct_blob = isinstance(storage, VercelBlobStorageProvider) and bool(
        os.getenv("BLOB_READ_WRITE_TOKEN")
    )
    if not can_direct_blob:
        return DirectUploadInitResponse(mode="proxy")

    media_id = uuid.uuid4()
    storage_key = f"{user.id}/media/{media_id}.{ext}"
    pathname = f"originals/{storage_key}"
    grant_token = create_blob_upload_grant(
        user_id=user.id,
        media_id=media_id,
        pathname=pathname,
        mime_type=resolved_mime,
        max_size_bytes=max_allowed,
    )
    return DirectUploadInitResponse(
        mode="vercel_blob",
        media_id=media_id,
        storage_key=storage_key,
        pathname=pathname,
        mime_type=resolved_mime,
        upload_grant_token=grant_token,
    )


@router.post("/direct/complete", response_model=MediaItemResponse, status_code=status.HTTP_201_CREATED)
async def complete_direct_upload(
    request: Request,
    media_id: uuid.UUID = Form(...),
    storage_key: str = Form(...),
    original_filename: str = Form(...),
    mime_type: str | None = Form(default=None),
    album_id: uuid.UUID | None = Form(default=None),
    taken_at: str | None = Form(default=None),
    width: int | None = Form(default=None),
    height: int | None = Form(default=None),
    replace_media_id: uuid.UUID | None = Form(default=None),
    poster: UploadFile | None = File(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MediaItemResponse:
    settings = get_settings()
    expected_prefix = f"{user.id}/media/{media_id}."
    cleaned_key = storage_key.replace("\\", "/").lstrip("/")
    if ".." in cleaned_key.split("/") or not cleaned_key.startswith(expected_prefix):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid storage key for this user.",
        )

    replace_target: MediaItem | None = None
    if replace_media_id is not None:
        replace_target = (
            db.query(MediaItem)
            .filter(
                MediaItem.id == replace_media_id,
                MediaItem.user_id == user.id,
                MediaItem.deleted_at.is_(None),
            )
            .first()
        )
        if replace_target is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Item to replace was not found.",
            )

    if replace_target is None:
        existing = db.query(MediaItem).filter(MediaItem.id == media_id).first()
        if existing is not None:
            if existing.user_id != user.id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden.")
            album_map = get_album_ids_map(db, [existing.id])
            return serialize_media(existing, album_ids=album_map.get(existing.id, []))

    target_album: Album | None = None
    if album_id is not None:
        target_album = (
            db.query(Album)
            .filter(Album.id == album_id, Album.user_id == user.id, Album.deleted_at.is_(None))
            .first()
        )
        if target_album is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target album not found.")

    ext, media_type, resolved_mime = resolve_upload_extension_and_type(original_filename, mime_type)
    if cleaned_key != f"{user.id}/media/{media_id}.{ext}":
        # Trust the stored key extension if MIME resolved differently.
        key_ext = Path(cleaned_key).suffix.lower()
        ext, media_type, resolved_mime = resolve_upload_extension_and_type(f"file{key_ext}", mime_type)

    storage = get_storage_provider()
    orig_size = storage.head_object("originals", cleaned_key)
    if orig_size is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Uploaded file not found in cloud storage.",
        )

    max_allowed = (
        settings.MAX_VIDEO_SIZE_BYTES if media_type == "video" else settings.MAX_PHOTO_SIZE_BYTES
    )
    if orig_size <= 0 or orig_size > max_allowed:
        storage.delete_object("originals", cleaned_key)
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"{media_type.capitalize()} exceeds maximum size of {max_allowed // (1024 * 1024)} MB.",
        )
    reclaimed = (
        int(replace_target.file_size_bytes) + int(replace_target.thumbnail_size_bytes)
        if replace_target is not None
        else 0
    )
    if int(user.storage_used_bytes) - reclaimed + orig_size > int(user.storage_quota_bytes):
        storage.delete_object("originals", cleaned_key)
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Storage quota exceeded. Delete unused items or free space before uploading.",
        )

    poster_bytes = await poster.read() if poster is not None else None
    thumb_bytes: bytes | None = None
    preview_bytes: bytes | None = None
    exif_taken_at: datetime | None = None
    final_width = width
    final_height = height

    if media_type == "photo":
        if poster_bytes:
            # Fast path: client already generated a 600px thumbnail & dimensions on device.
            # Avoid downloading the multi-MB original back from cloud storage.
            thumb_bytes = build_poster_thumbnail(poster_bytes)
        elif orig_size <= 20 * 1024 * 1024:
            try:
                raw_bytes, _ = storage.get_object("originals", cleaned_key)
                prepared = inspect_and_prepare_media(
                    filename=f"photo.{ext}",
                    raw_bytes=raw_bytes,
                    poster_bytes=None,
                )
                thumb_bytes = prepared["thumb_bytes"]
                preview_bytes = prepared["preview_bytes"]
                exif_taken_at = prepared["exif_taken_at"]
                final_width = prepared["width"] or final_width
                final_height = prepared["height"] or final_height
            except (HTTPException, Exception):
                thumb_bytes = None
    else:
        thumb_bytes = build_poster_thumbnail(poster_bytes)

    thumb_total_size = (len(thumb_bytes) if thumb_bytes else 0) + (
        len(preview_bytes) if preview_bytes else 0
    )
    total_delta = orig_size + thumb_total_size

    thumb_key: str | None = None
    preview_key: str | None = None
    try:
        if thumb_bytes:
            thumb_key = f"{user.id}/media/{media_id}_thumb.webp"
            storage.put_object("thumbnails", thumb_key, thumb_bytes, "image/webp")
        if preview_bytes:
            preview_key = f"{user.id}/media/{media_id}_preview.webp"
            storage.put_object("thumbnails", preview_key, preview_bytes, "image/webp")
    except Exception:
        if thumb_key:
            storage.delete_object("thumbnails", thumb_key)
        if preview_key:
            storage.delete_object("thumbnails", preview_key)
        thumb_key = None
        preview_key = None
        thumb_total_size = 0
        total_delta = orig_size

    parsed_taken_at = _parse_iso_datetime(taken_at) or exif_taken_at or utcnow()
    safe_name = Path(original_filename or f"upload.{ext}").name[:255]

    if replace_target is not None:
        delete_media_files(replace_target)
        replace_target.media_type = media_type
        replace_target.original_filename = safe_name
        replace_target.mime_type = resolved_mime
        replace_target.file_size_bytes = orig_size
        replace_target.thumbnail_size_bytes = thumb_total_size
        replace_target.storage_key = cleaned_key
        replace_target.thumbnail_key = thumb_key
        replace_target.preview_key = preview_key
        replace_target.width = final_width
        replace_target.height = final_height
        if taken_at or exif_taken_at:
            replace_target.taken_at = parsed_taken_at
        user.storage_used_bytes = max(0, int(user.storage_used_bytes) - reclaimed + total_delta)
        log_activity(
            db,
            user_id=user.id,
            action="media.replaced",
            entity_type=replace_target.media_type,
            entity_id=str(replace_target.id),
            summary=f"Replaced {replace_target.media_type} {replace_target.original_filename}",
            ip_address=get_client_ip(request),
        )
        db.commit()
        db.refresh(replace_target)
        album_map = get_album_ids_map(db, [replace_target.id])
        return serialize_media(replace_target, album_ids=album_map.get(replace_target.id, []))

    item = MediaItem(
        id=media_id,
        user_id=user.id,
        media_type=media_type,
        original_filename=safe_name,
        mime_type=resolved_mime,
        file_size_bytes=orig_size,
        thumbnail_size_bytes=thumb_total_size,
        storage_key=cleaned_key,
        thumbnail_key=thumb_key,
        preview_key=preview_key,
        width=final_width,
        height=final_height,
        tags=[],
        taken_at=parsed_taken_at,
        is_favorite=False,
    )
    db.add(item)
    user.storage_used_bytes = int(user.storage_used_bytes) + total_delta

    album_ids: list[uuid.UUID] = []
    if target_album is not None:
        db.flush()
        max_pos = (
            db.query(AlbumMedia.position)
            .filter(AlbumMedia.album_id == target_album.id)
            .order_by(AlbumMedia.position.desc())
            .first()
        )
        next_pos = (max_pos[0] + 1) if max_pos else 0
        db.add(AlbumMedia(album_id=target_album.id, media_id=item.id, position=next_pos))
        album_ids.append(target_album.id)

    log_activity(
        db,
        user_id=user.id,
        action="media.uploaded",
        entity_type=item.media_type,
        entity_id=str(item.id),
        summary=f"Uploaded {item.media_type} {item.original_filename}",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(item)
    return serialize_media(item, album_ids=album_ids)


@router.get("", response_model=MediaListResponse)
def list_media(
    media_type: Literal["all", "photo", "video"] = Query(default="all"),
    favorite: bool | None = Query(default=None),
    tag: str | None = Query(default=None),
    album_id: uuid.UUID | None = Query(default=None),
    q: str | None = Query(default=None),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    sort: Literal[
        "taken_desc",
        "taken_asc",
        "uploaded_desc",
        "uploaded_asc",
        "name_asc",
        "size_desc",
    ] = Query(default="taken_desc"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MediaListResponse:
    query = db.query(MediaItem).filter(
        MediaItem.user_id == user.id,
        MediaItem.deleted_at.is_(None),
    )
    if media_type != "all":
        query = query.filter(MediaItem.media_type == media_type)
    if favorite is not None:
        query = query.filter(MediaItem.is_favorite.is_(favorite))
    if album_id is not None:
        query = query.join(AlbumMedia, AlbumMedia.media_id == MediaItem.id).filter(
            AlbumMedia.album_id == album_id
        )

    dt_from = _parse_iso_datetime(date_from)
    dt_to = _parse_iso_datetime(date_to)
    if dt_from is not None:
        query = query.filter(MediaItem.taken_at >= dt_from)
    if dt_to is not None:
        query = query.filter(MediaItem.taken_at <= dt_to)

    all_rows = query.all()

    # Gather available tags from all non-deleted user media for filter chips.
    tag_source = (
        db.query(MediaItem.tags)
        .filter(MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .all()
    )
    tag_map: dict[str, str] = {}
    for (row_tags,) in tag_source:
        for t in row_tags or []:
            tag_map.setdefault(t.lower(), t)
    available_tags = sorted(tag_map.values(), key=lambda x: x.lower())

    # Portable case-insensitive tag & keyword matching across PostgreSQL & SQLite.
    filtered = all_rows
    if tag and tag.strip():
        needle = tag.strip().lower()
        filtered = [m for m in filtered if any(t.lower() == needle for t in (m.tags or []))]
    if q and q.strip():
        term = q.strip().lower()
        filtered = [
            m
            for m in filtered
            if term in (m.original_filename or "").lower()
            or term in (m.caption or "").lower()
            or term in (m.description or "").lower()
            or term in (m.location_label or "").lower()
            or any(term in t.lower() for t in (m.tags or []))
        ]

    # Sort deterministically.
    def _taken_key(m: MediaItem) -> float:
        ref = m.taken_at or m.created_at
        return ensure_utc(ref).timestamp()

    if sort == "taken_desc":
        filtered.sort(key=_taken_key, reverse=True)
    elif sort == "taken_asc":
        filtered.sort(key=_taken_key)
    elif sort == "uploaded_desc":
        filtered.sort(key=lambda m: ensure_utc(m.created_at).timestamp(), reverse=True)
    elif sort == "uploaded_asc":
        filtered.sort(key=lambda m: ensure_utc(m.created_at).timestamp())
    elif sort == "name_asc":
        filtered.sort(key=lambda m: (m.caption or m.original_filename).lower())
    elif sort == "size_desc":
        filtered.sort(key=lambda m: int(m.file_size_bytes), reverse=True)

    total = len(filtered)
    page = filtered[offset : offset + limit]
    album_map = get_album_ids_map(db, [m.id for m in page])
    return MediaListResponse(
        items=[serialize_media(m, album_ids=album_map.get(m.id, [])) for m in page],
        total=total,
        available_tags=available_tags,
    )


@router.get("/{media_id}", response_model=MediaItemResponse)
def get_media(
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MediaItemResponse:
    item = (
        db.query(MediaItem)
        .filter(MediaItem.id == media_id, MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .first()
    )
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found.")
    album_map = get_album_ids_map(db, [item.id])
    return serialize_media(item, album_ids=album_map.get(item.id, []))


@router.patch("/{media_id}", response_model=MediaItemResponse)
def update_media(
    media_id: uuid.UUID,
    payload: UpdateMediaRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MediaItemResponse:
    item = (
        db.query(MediaItem)
        .filter(MediaItem.id == media_id, MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .first()
    )
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found.")

    data = payload.model_dump(exclude_unset=True)
    if "caption" in data:
        item.caption = data["caption"].strip() if data["caption"] else None
    if "description" in data:
        item.description = data["description"].strip() if data["description"] else None
    if "tags" in data:
        item.tags = normalize_tags(data["tags"])
    if "taken_at" in data:
        item.taken_at = ensure_utc(data["taken_at"]) if data["taken_at"] else None
    if "location_label" in data:
        item.location_label = data["location_label"].strip() if data["location_label"] else None
    if "is_favorite" in data and data["is_favorite"] is not None:
        item.is_favorite = bool(data["is_favorite"])

    db.commit()
    db.refresh(item)
    album_map = get_album_ids_map(db, [item.id])
    return serialize_media(item, album_ids=album_map.get(item.id, []))


@router.delete("/{media_id}", response_model=MessageResponse)
def trash_media(
    media_id: uuid.UUID,
    request: Request,
    permanent: bool = Query(default=False),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    query = db.query(MediaItem).filter(MediaItem.id == media_id, MediaItem.user_id == user.id)
    if not permanent:
        query = query.filter(MediaItem.deleted_at.is_(None))
    item = query.first()
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found.")

    if permanent:
        delete_media_files(item)
        reclaimed = int(item.file_size_bytes) + int(item.thumbnail_size_bytes)
        user.storage_used_bytes = max(0, int(user.storage_used_bytes) - reclaimed)
        name = item.original_filename
        mtype = item.media_type
        db.delete(item)
        log_activity(
            db,
            user_id=user.id,
            action="media.permanently_deleted",
            entity_type=mtype,
            entity_id=str(media_id),
            summary=f"Permanently deleted {name}",
            ip_address=get_client_ip(request),
        )
        db.commit()
        return MessageResponse(message="Permanently deleted.")

    item.deleted_at = utcnow()
    log_activity(
        db,
        user_id=user.id,
        action="media.trashed",
        entity_type=item.media_type,
        entity_id=str(item.id),
        summary=f"Moved {item.original_filename} to trash",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Moved to trash. You can restore it from Trash within 30 days.")


@router.post("/bulk/trash", response_model=MessageResponse)
def bulk_trash_media(
    payload: BulkMediaIdsRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    query = db.query(MediaItem).filter(
        MediaItem.user_id == user.id,
        MediaItem.id.in_(payload.media_ids),
    )
    if not payload.permanent:
        query = query.filter(MediaItem.deleted_at.is_(None))
    rows = query.all()

    if payload.permanent:
        reclaimed = 0
        for row in rows:
            delete_media_files(row)
            reclaimed += int(row.file_size_bytes) + int(row.thumbnail_size_bytes)
            db.delete(row)
        user.storage_used_bytes = max(0, int(user.storage_used_bytes) - reclaimed)
        if rows:
            log_activity(
                db,
                user_id=user.id,
                action="media.bulk_permanently_deleted",
                entity_type="media",
                summary=f"Permanently deleted {len(rows)} item(s)",
                ip_address=get_client_ip(request),
            )
        db.commit()
        return MessageResponse(message=f"Permanently deleted {len(rows)} item(s).")

    now = utcnow()
    for row in rows:
        row.deleted_at = now
    if rows:
        log_activity(
            db,
            user_id=user.id,
            action="media.bulk_trashed",
            entity_type="media",
            summary=f"Moved {len(rows)} item(s) to trash",
            ip_address=get_client_ip(request),
        )
    db.commit()
    return MessageResponse(message=f"Moved {len(rows)} item(s) to trash.")


@router.post("/bulk/favorite", response_model=MessageResponse)
def bulk_favorite_media(
    payload: BulkFavoriteRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    rows = (
        db.query(MediaItem)
        .filter(
            MediaItem.user_id == user.id,
            MediaItem.id.in_(payload.media_ids),
            MediaItem.deleted_at.is_(None),
        )
        .all()
    )
    for row in rows:
        row.is_favorite = payload.is_favorite
    db.commit()
    verb = "Added to" if payload.is_favorite else "Removed from"
    return MessageResponse(message=f"{verb} favorites for {len(rows)} item(s).")


@router.post("/bulk/download")
def bulk_download_media(
    payload: BulkMediaIdsRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    rows = (
        db.query(MediaItem)
        .filter(
            MediaItem.user_id == user.id,
            MediaItem.id.in_(payload.media_ids),
            MediaItem.deleted_at.is_(None),
        )
        .all()
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No matching media items found.")

    storage = get_storage_provider()
    buf = io.BytesIO()
    used_names: dict[str, int] = {}

    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_STORED) as zf:
        for item in rows:
            try:
                data, _ = storage.get_object("originals", item.storage_key)
            except FileNotFoundError:
                continue
            base_name = item.original_filename
            if base_name in used_names:
                used_names[base_name] += 1
                dot = base_name.rfind(".")
                if dot > 0:
                    arcname = f"{base_name[:dot]}_{used_names[base_name]}{base_name[dot:]}"
                else:
                    arcname = f"{base_name}_{used_names[base_name]}"
            else:
                used_names[base_name] = 0
                arcname = base_name
            zf.writestr(arcname, data)

    buf.seek(0)
    filename = f"karmchive_media_{utcnow().strftime('%Y%m%d_%H%M%S')}.zip"
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _authorize_media_request(
    media_id: uuid.UUID,
    variant: str,
    credentials: HTTPAuthorizationCredentials | None,
    uid: str | None,
    exp: int | None,
    sig: str | None,
    db: Session,
) -> uuid.UUID:
    """Authorize either via Bearer JWT + active session OR valid HMAC signed query params."""
    if credentials is not None and credentials.scheme.lower() == "bearer":
        try:
            payload = decode_token(credentials.credentials, expected_type="access")
            user_id = uuid.UUID(str(payload["sub"]))
            session_id = uuid.UUID(str(payload["sid"]))
        except Exception:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid access token.")
        session = db.get(UserSession, session_id)
        if (
            session is None
            or session.user_id != user_id
            or session.revoked_at is not None
            or ensure_utc(session.expires_at) <= utcnow()
        ):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session is no longer active.")
        return user_id

    if uid and exp is not None and sig:
        try:
            owner_uuid = uuid.UUID(uid)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid signature parameters.")
        if not verify_media_signature(media_id, owner_uuid, variant, exp, sig):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Media link expired or invalid.")
        return owner_uuid

    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")


@router.get("/{media_id}/file/{variant}")
def serve_media_file(
    media_id: uuid.UUID,
    variant: Literal["thumbnail", "preview", "original", "download"],
    request: Request,
    uid: str | None = Query(default=None),
    exp: int | None = Query(default=None),
    sig: str | None = Query(default=None),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> Response:
    authorized_user_id = _authorize_media_request(media_id, variant, credentials, uid, exp, sig, db)

    # Allow serving thumbnails inside Trash when authorized (e.g. Trash preview) as long as user owns item.
    item = (
        db.query(MediaItem)
        .filter(MediaItem.id == media_id, MediaItem.user_id == authorized_user_id)
        .first()
    )
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found.")

    storage = get_storage_provider()

    if variant == "thumbnail":
        if not item.thumbnail_key:
            # Auto-heal missing thumbnails for existing HEIC/photo uploads using pillow-heif.
            if item.media_type == "photo" and int(item.file_size_bytes) <= 25 * 1024 * 1024:
                try:
                    raw_bytes, _ = storage.get_object("originals", item.storage_key)
                    ext = Path(item.original_filename or "photo.heic").suffix.lstrip(".") or "heic"
                    prepared = inspect_and_prepare_media(filename=f"heal.{ext}", raw_bytes=raw_bytes)
                    thumb_bytes: bytes | None = prepared["thumb_bytes"]
                    if thumb_bytes:
                        new_thumb_key = f"{item.user_id}/media/{item.id}_thumb.webp"
                        storage.put_object("thumbnails", new_thumb_key, thumb_bytes, "image/webp")
                        item.thumbnail_key = new_thumb_key
                        item.thumbnail_size_bytes = int(item.thumbnail_size_bytes) + len(thumb_bytes)
                        if not item.width and prepared["width"]:
                            item.width = prepared["width"]
                        if not item.height and prepared["height"]:
                            item.height = prepared["height"]
                        owner = db.get(User, item.user_id)
                        if owner is not None:
                            owner.storage_used_bytes = int(owner.storage_used_bytes) + len(thumb_bytes)
                        db.commit()
                        return Response(
                            content=thumb_bytes,
                            media_type="image/webp",
                            headers={"Cache-Control": "private, max-age=86400"},
                        )
                except Exception:
                    pass
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail unavailable.")
        bucket_kind = "thumbnails"
        key = item.thumbnail_key
    elif variant == "preview":
        if item.preview_key:
            bucket_kind = "thumbnails"
            key = item.preview_key
        else:
            bucket_kind = "originals"
            key = item.storage_key
    else:
        bucket_kind = "originals"
        key = item.storage_key

    headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=300",
    }
    if variant == "download":
        safe_dl = item.original_filename.replace('"', "")
        headers["Content-Disposition"] = f'attachment; filename="{safe_dl}"'

    # True byte-range streaming for instant mobile video playback & seeking!
    range_header = request.headers.get("range")
    if range_header and variant in ("original", "preview") and range_header.startswith("bytes="):
        spec = range_header[len("bytes=") :].split(",")[0].strip()
        if "-" in spec:
            if bucket_kind == "originals" and int(item.file_size_bytes) > 0:
                total_len = int(item.file_size_bytes)
            else:
                head_len = storage.head_object(bucket_kind, key)  # type: ignore[arg-type]
                if head_len is None:
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored file not found.")
                total_len = head_len

            start_str, end_str = spec.split("-", 1)
            try:
                start = int(start_str) if start_str else 0
                if end_str:
                    end = min(int(end_str), total_len - 1)
                    # Also cap very large explicit ranges to stay safely under Vercel's 4.5 MB cap.
                    if end - start + 1 > 3 * 1024 * 1024:
                        end = start + 2 * 1024 * 1024 - 1
                elif total_len > 2 * 1024 * 1024:
                    end = min(start + 2 * 1024 * 1024 - 1, total_len - 1)
                else:
                    end = total_len - 1
            except ValueError:
                raise HTTPException(status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE)
            if start >= total_len or start < 0 or end < start:
                return Response(
                    status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE,
                    headers={"Content-Range": f"bytes */{total_len}"},
                )
            try:
                chunk, content_type = storage.get_range(bucket_kind, key, start, end)  # type: ignore[arg-type]
            except FileNotFoundError:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored file not found.")
            except Exception:
                logger.exception("Storage range read failed for media %s", media_id)
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Cloud storage is temporarily unavailable.",
                )
            headers["Content-Range"] = f"bytes {start}-{end}/{total_len}"
            headers["Content-Length"] = str(len(chunk))
            return StreamingResponse(
                io.BytesIO(chunk),
                status_code=status.HTTP_206_PARTIAL_CONTENT,
                media_type=content_type or item.mime_type,
                headers=headers,
            )

    try:
        chunks, content_type, total_len = storage.iter_object(bucket_kind, key)  # type: ignore[arg-type]
    except FileNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored file not found.")
    except Exception:
        logger.exception("Storage read failed for media %s", media_id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Cloud storage is temporarily unavailable.",
        )

    if total_len is not None:
        headers["Content-Length"] = str(total_len)
    return StreamingResponse(chunks, media_type=content_type, headers=headers)
