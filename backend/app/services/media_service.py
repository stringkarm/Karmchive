import io
import json
import mimetypes
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

import jwt
from fastapi import HTTPException, status
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

try:
    import pillow_heif

    pillow_heif.register_heif_opener()
except Exception:
    pass

from app.core.config import get_settings
from app.core.security import sign_media_access
from app.core.storage import get_storage_provider
from app.models.archive import Album, AlbumMedia, MediaItem
from app.schemas.archive import AlbumResponse, MediaItemResponse

PHOTO_EXTENSIONS: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".jfif": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".heic": "image/heic",
    ".heif": "image/heif",
    ".gif": "image/gif",
}

VIDEO_EXTENSIONS: dict[str, str] = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v",
    ".webm": "video/webm",
    ".3gp": "video/3gpp",
}

MIME_TO_EXTENSION: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/heic": ".heic",
    "image/heif": ".heif",
    "image/gif": ".gif",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-m4v": ".m4v",
    "video/webm": ".webm",
    "video/3gpp": ".3gp",
}

HEIC_BRANDS = {b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1"}


def resolve_upload_extension_and_type(
    filename: str,
    mime_type: str | None = None,
) -> tuple[str, Literal["photo", "video"], str]:
    """Resolve (ext_without_dot, media_type, resolved_mime) from filename or mobile MIME type."""
    safe_name = Path(filename or "upload").name
    ext = Path(safe_name).suffix.lower()
    norm_mime = (mime_type or "").split(";", 1)[0].strip().lower()

    if ext not in PHOTO_EXTENSIONS and ext not in VIDEO_EXTENSIONS:
        mapped_ext = MIME_TO_EXTENSION.get(norm_mime)
        if mapped_ext:
            ext = mapped_ext

    if ext in PHOTO_EXTENSIONS:
        return ext.lstrip("."), "photo", PHOTO_EXTENSIONS[ext]
    if ext in VIDEO_EXTENSIONS:
        return ext.lstrip("."), "video", VIDEO_EXTENSIONS[ext]

    guessed, _ = mimetypes.guess_type(safe_name)
    raise HTTPException(
        status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
        detail=(
            f"Unsupported file type ({ext or norm_mime or guessed or 'unknown'}). "
            "Supported formats: JPG, JPEG, PNG, WEBP, HEIC, HEIF, GIF, MP4, MOV, M4V, WEBM, 3GP."
        ),
    )


def create_blob_upload_grant(
    *,
    user_id: uuid.UUID,
    media_id: uuid.UUID,
    pathname: str,
    mime_type: str,
    max_size_bytes: int,
) -> str:
    """Create a short-lived HS256 grant JWT authorizing the uploader service to sign one Blob token."""
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "mid": str(media_id),
        "pathname": pathname,
        "mime_type": mime_type,
        "max_size_bytes": int(max_size_bytes),
        "type": "blob_upload_grant",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=10)).timestamp()),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")


def normalize_tags(raw_tags: list[str] | str | None) -> list[str]:
    """Normalize tags from a list, comma-separated string, or JSON array string."""
    if raw_tags is None:
        return []
    items: list[str] = []
    if isinstance(raw_tags, str):
        text = raw_tags.strip()
        if not text:
            return []
        if text.startswith("["):
            try:
                parsed = json.loads(text)
                if isinstance(parsed, list):
                    items = [str(x) for x in parsed]
                else:
                    items = [text]
            except json.JSONDecodeError:
                items = text.split(",")
        else:
            items = text.split(",")
    else:
        items = [str(x) for x in raw_tags]

    seen: set[str] = set()
    cleaned: list[str] = []
    for tag in items:
        norm = tag.strip()
        if not norm:
            continue
        lower = norm.lower()
        if lower in seen:
            continue
        seen.add(lower)
        cleaned.append(norm[:40])
        if len(cleaned) >= 30:
            break
    return cleaned


def _extract_exif_taken_at(img: Image.Image) -> datetime | None:
    try:
        exif = img.getexif()
        if not exif:
            return None
        raw = exif.get(36867) or exif.get(306)  # DateTimeOriginal or DateTime
        if isinstance(raw, str):
            parsed = datetime.strptime(raw.strip(), "%Y:%m:%d %H:%M:%S")
            return parsed.replace(tzinfo=timezone.utc)
    except Exception:
        return None
    return None


def _build_webp_variant(img: Image.Image, max_dim: int, quality: int) -> bytes:
    work = img.copy()
    if work.mode not in ("RGB", "RGBA"):
        work = work.convert("RGB")
    work.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    work.save(buf, format="WEBP", quality=quality)
    return buf.getvalue()


def inspect_and_prepare_media(
    *,
    filename: str,
    raw_bytes: bytes,
    poster_bytes: bytes | None = None,
) -> dict:
    """Validate uploaded photo/video bytes and build separate thumbnail/preview derivatives.

    NEVER re-encodes or compresses the original bytes.
    """
    settings = get_settings()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

    safe_name = Path(filename or "upload").name
    ext = Path(safe_name).suffix.lower()

    if ext in PHOTO_EXTENSIONS:
        if len(raw_bytes) > settings.MAX_PHOTO_SIZE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Photo exceeds maximum size of {settings.MAX_PHOTO_SIZE_BYTES // (1024 * 1024)} MB.",
            )
        media_type = "photo"
        mime_type = PHOTO_EXTENSIONS[ext]
        width: int | None = None
        height: int | None = None
        exif_taken_at: datetime | None = None
        thumb_bytes: bytes | None = None
        preview_bytes: bytes | None = None

        if ext in (".heic", ".heif"):
            # Validate ISO BMFF HEIC/HEIF signature if Pillow cannot natively decode it.
            is_heic_box = len(raw_bytes) >= 12 and raw_bytes[4:8] == b"ftyp" and raw_bytes[8:12] in HEIC_BRANDS
            try:
                with Image.open(io.BytesIO(raw_bytes)) as img:
                    exif_taken_at = _extract_exif_taken_at(img)
                    oriented = ImageOps.exif_transpose(img)
                    width, height = oriented.size
                    thumb_bytes = _build_webp_variant(oriented, 600, 86)
                    preview_bytes = _build_webp_variant(oriented, 2400, 92)
            except (UnidentifiedImageError, OSError):
                if not is_heic_box:
                    raise HTTPException(
                        status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                        detail="Invalid HEIC/HEIF image file.",
                    )
        else:
            try:
                with Image.open(io.BytesIO(raw_bytes)) as img:
                    detected = (img.format or "").upper()
                    if detected not in {"JPEG", "PNG", "WEBP", "GIF"}:
                        raise HTTPException(
                            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                            detail="Unsupported image format. Please upload JPG, JPEG, PNG, WEBP, GIF, HEIC, or HEIF.",
                        )
                    exif_taken_at = _extract_exif_taken_at(img)
                    oriented = ImageOps.exif_transpose(img)
                    width, height = oriented.size
                    thumb_bytes = _build_webp_variant(oriented, 600, 86)
                    preview_bytes = _build_webp_variant(oriented, 2400, 92)
            except (UnidentifiedImageError, OSError):
                raise HTTPException(
                    status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                    detail="File is not a valid image.",
                )

        return {
            "media_type": media_type,
            "ext": ext.lstrip("."),
            "mime_type": mime_type,
            "original_filename": safe_name[:255],
            "width": width,
            "height": height,
            "exif_taken_at": exif_taken_at,
            "thumb_bytes": thumb_bytes,
            "preview_bytes": preview_bytes,
        }

    if ext in VIDEO_EXTENSIONS:
        if len(raw_bytes) > settings.MAX_VIDEO_SIZE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Video exceeds maximum size of {settings.MAX_VIDEO_SIZE_BYTES // (1024 * 1024)} MB.",
            )
        # Validate MP4/MOV/M4V/3GP ISO BMFF or WEBM EBML container magic bytes.
        is_isobmff = len(raw_bytes) >= 12 and raw_bytes[4:8] == b"ftyp"
        is_webm = ext == ".webm" and len(raw_bytes) >= 4 and raw_bytes[:4] == b"\x1a\x45\xdf\xa3"
        if not (is_isobmff or is_webm):
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="File is not a valid MP4, MOV, M4V, 3GP, or WEBM video container.",
            )
        thumb_bytes = None
        if poster_bytes:
            try:
                with Image.open(io.BytesIO(poster_bytes)) as poster_img:
                    thumb_bytes = _build_webp_variant(ImageOps.exif_transpose(poster_img), 480, 80)
            except (UnidentifiedImageError, OSError):
                thumb_bytes = None

        return {
            "media_type": "video",
            "ext": ext.lstrip("."),
            "mime_type": VIDEO_EXTENSIONS[ext],
            "original_filename": safe_name[:255],
            "width": None,
            "height": None,
            "exif_taken_at": None,
            "thumb_bytes": thumb_bytes,
            "preview_bytes": None,
        }

    guessed, _ = mimetypes.guess_type(safe_name)
    raise HTTPException(
        status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
        detail=(
            f"Unsupported file type ({ext or guessed or 'unknown'}). "
            "Supported formats: JPG, JPEG, PNG, WEBP, HEIC, MP4, MOV."
        ),
    )


def build_poster_thumbnail(poster_bytes: bytes | None) -> bytes | None:
    """Convert an optional client-captured poster/preview image into a 600px WebP thumbnail."""
    if not poster_bytes:
        return None
    try:
        with Image.open(io.BytesIO(poster_bytes)) as poster_img:
            return _build_webp_variant(ImageOps.exif_transpose(poster_img), 600, 84)
    except (UnidentifiedImageError, OSError):
        return None


def build_signed_media_url(media_id: uuid.UUID, user_id: uuid.UUID, variant: str) -> str:
    ttl = get_settings().SIGNED_MEDIA_URL_TTL_SECONDS
    exp = int(time.time()) + ttl
    sig = sign_media_access(media_id, user_id, variant, exp)
    return f"/api/v1/media/{media_id}/file/{variant}?uid={user_id}&exp={exp}&sig={sig}"


def serialize_media(item: MediaItem, album_ids: list[uuid.UUID] | None = None) -> MediaItemResponse:
    thumb_url = (
        build_signed_media_url(item.id, item.user_id, "thumbnail")
        if (item.thumbnail_key or item.media_type == "photo")
        else None
    )
    preview_url = (
        build_signed_media_url(item.id, item.user_id, "preview") if item.preview_key else None
    )
    return MediaItemResponse(
        id=item.id,
        media_type=item.media_type,  # type: ignore[arg-type]
        original_filename=item.original_filename,
        mime_type=item.mime_type,
        file_size_bytes=int(item.file_size_bytes),
        thumbnail_size_bytes=int(item.thumbnail_size_bytes),
        width=item.width,
        height=item.height,
        duration_seconds=item.duration_seconds,
        caption=item.caption,
        description=item.description,
        tags=list(item.tags or []),
        taken_at=item.taken_at,
        location_label=item.location_label,
        is_favorite=bool(item.is_favorite),
        album_ids=album_ids or [],
        thumbnail_url=thumb_url,
        preview_url=preview_url,
        original_url=build_signed_media_url(item.id, item.user_id, "original"),
        download_url=build_signed_media_url(item.id, item.user_id, "download"),
        created_at=item.created_at,
        updated_at=item.updated_at,
    )


def delete_media_files(item: MediaItem) -> None:
    storage = get_storage_provider()
    for bucket, key in (
        ("originals", item.storage_key),
        ("thumbnails", item.thumbnail_key),
        ("thumbnails", item.preview_key),
    ):
        if key:
            try:
                storage.delete_object(bucket, key)  # type: ignore[arg-type]
            except Exception:
                pass


def resolve_album_cover_url(db: Session, album: Album) -> tuple[int, str | None]:
    """Return (active_media_count, signed_cover_url) for an album."""
    links = (
        db.query(AlbumMedia, MediaItem)
        .join(MediaItem, AlbumMedia.media_id == MediaItem.id)
        .filter(
            AlbumMedia.album_id == album.id,
            MediaItem.deleted_at.is_(None),
        )
        .order_by(AlbumMedia.position.asc())
        .all()
    )
    count = len(links)
    cover_item: MediaItem | None = None
    if album.cover_media_id:
        candidate = (
            db.query(MediaItem)
            .filter(
                MediaItem.id == album.cover_media_id,
                MediaItem.user_id == album.user_id,
                MediaItem.deleted_at.is_(None),
            )
            .first()
        )
        if candidate and (candidate.thumbnail_key or candidate.media_type == "photo"):
            cover_item = candidate

    if cover_item is None:
        for _, m in links:
            if m.thumbnail_key:
                cover_item = m
                break
        if cover_item is None:
            for _, m in links:
                if m.media_type == "photo":
                    cover_item = m
                    break

    if cover_item is None:
        return count, None

    variant = "thumbnail" if cover_item.thumbnail_key else "original"
    return count, build_signed_media_url(cover_item.id, cover_item.user_id, variant)


def serialize_album(db: Session, album: Album) -> AlbumResponse:
    count, cover_url = resolve_album_cover_url(db, album)
    return AlbumResponse(
        id=album.id,
        title=album.title,
        description=album.description,
        category=album.category,
        cover_media_id=album.cover_media_id,
        cover_url=cover_url,
        event_date=album.event_date,
        location_label=album.location_label,
        tags=list(album.tags or []),
        is_favorite=bool(album.is_favorite),
        media_count=count,
        created_at=album.created_at,
        updated_at=album.updated_at,
    )


def get_album_ids_map(db: Session, media_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[uuid.UUID]]:
    if not media_ids:
        return {}
    rows = (
        db.query(AlbumMedia.media_id, AlbumMedia.album_id)
        .join(Album, AlbumMedia.album_id == Album.id)
        .filter(AlbumMedia.media_id.in_(media_ids), Album.deleted_at.is_(None))
        .all()
    )
    mapping: dict[uuid.UUID, list[uuid.UUID]] = {}
    for mid, aid in rows:
        mapping.setdefault(mid, []).append(aid)
    return mapping
