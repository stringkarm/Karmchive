import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import ensure_utc, utcnow
from app.models.archive import Album, AlbumMedia, DEFAULT_ALBUM_CATEGORIES, MediaItem
from app.models.user import User
from app.schemas.archive import (
    AlbumAddMediaRequest,
    AlbumCreateRequest,
    AlbumDetailResponse,
    AlbumReorderRequest,
    AlbumResponse,
    AlbumUpdateRequest,
)
from app.schemas.auth import MessageResponse
from app.services.media_service import (
    get_album_ids_map,
    normalize_tags,
    serialize_album,
    serialize_media,
)
from app.services.user_service import log_activity

router = APIRouter(prefix="/albums", tags=["Albums & Collections"])


def _get_user_album(db: Session, user_id: uuid.UUID, album_id: uuid.UUID) -> Album:
    album = (
        db.query(Album)
        .filter(Album.id == album_id, Album.user_id == user_id, Album.deleted_at.is_(None))
        .first()
    )
    if album is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Album not found.")
    return album


@router.get("/categories", response_model=list[str])
def list_categories(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[str]:
    custom_rows = (
        db.query(Album.category)
        .filter(Album.user_id == user.id, Album.deleted_at.is_(None))
        .distinct()
        .all()
    )
    seen = {c.lower() for c in DEFAULT_ALBUM_CATEGORIES}
    categories = list(DEFAULT_ALBUM_CATEGORIES)
    for (cat,) in custom_rows:
        if cat and cat.lower() not in seen:
            seen.add(cat.lower())
            categories.append(cat)
    return categories


@router.get("", response_model=list[AlbumResponse])
def list_albums(
    q: str | None = Query(default=None),
    category: str | None = Query(default=None),
    favorite: bool | None = Query(default=None),
    sort: Literal["updated_desc", "created_desc", "title_asc", "date_desc"] = Query(default="updated_desc"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[AlbumResponse]:
    query = db.query(Album).filter(Album.user_id == user.id, Album.deleted_at.is_(None))
    if category and category.strip() and category.strip().lower() != "all":
        query = query.filter(Album.category == category.strip())
    if favorite is not None:
        query = query.filter(Album.is_favorite.is_(favorite))

    albums = query.all()
    if q and q.strip():
        term = q.strip().lower()
        albums = [
            a
            for a in albums
            if term in a.title.lower()
            or term in (a.description or "").lower()
            or term in (a.category or "").lower()
            or term in (a.location_label or "").lower()
            or any(term in t.lower() for t in (a.tags or []))
        ]

    if sort == "updated_desc":
        albums.sort(key=lambda a: ensure_utc(a.updated_at).timestamp(), reverse=True)
    elif sort == "created_desc":
        albums.sort(key=lambda a: ensure_utc(a.created_at).timestamp(), reverse=True)
    elif sort == "title_asc":
        albums.sort(key=lambda a: a.title.lower())
    elif sort == "date_desc":
        albums.sort(
            key=lambda a: (a.event_date.toordinal() if a.event_date else 0, ensure_utc(a.created_at).timestamp()),
            reverse=True,
        )

    return [serialize_album(db, album) for album in albums]


@router.post("", response_model=AlbumResponse, status_code=status.HTTP_201_CREATED)
def create_album(
    payload: AlbumCreateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlbumResponse:
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Album title is required.")

    cover_id = payload.cover_media_id
    if cover_id is not None:
        exists = (
            db.query(MediaItem.id)
            .filter(MediaItem.id == cover_id, MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
            .first()
        )
        if not exists:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cover media item not found.")

    album = Album(
        user_id=user.id,
        title=title,
        description=payload.description.strip() if payload.description else None,
        category=payload.category.strip()[:64] or "Personal",
        cover_media_id=cover_id,
        event_date=payload.event_date,
        location_label=payload.location_label.strip() if payload.location_label else None,
        tags=normalize_tags(payload.tags),
        is_favorite=payload.is_favorite,
    )
    db.add(album)
    db.flush()
    log_activity(
        db,
        user_id=user.id,
        action="album.created",
        entity_type="album",
        entity_id=str(album.id),
        summary=f"Created album “{album.title}”",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(album)
    return serialize_album(db, album)


@router.get("/{album_id}", response_model=AlbumDetailResponse)
def get_album_detail(
    album_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlbumDetailResponse:
    album = _get_user_album(db, user.id, album_id)
    summary = serialize_album(db, album)

    rows = (
        db.query(MediaItem)
        .join(AlbumMedia, AlbumMedia.media_id == MediaItem.id)
        .filter(
            AlbumMedia.album_id == album.id,
            MediaItem.deleted_at.is_(None),
        )
        .order_by(AlbumMedia.position.asc(), AlbumMedia.added_at.asc())
        .all()
    )
    album_map = get_album_ids_map(db, [m.id for m in rows])
    return AlbumDetailResponse(
        **summary.model_dump(),
        media=[serialize_media(m, album_ids=album_map.get(m.id, [])) for m in rows],
    )


@router.patch("/{album_id}", response_model=AlbumResponse)
def update_album(
    album_id: uuid.UUID,
    payload: AlbumUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlbumResponse:
    album = _get_user_album(db, user.id, album_id)
    data = payload.model_dump(exclude_unset=True)

    if "title" in data:
        cleaned = (data["title"] or "").strip()
        if not cleaned:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Title cannot be empty.")
        album.title = cleaned
    if "description" in data:
        album.description = data["description"].strip() if data["description"] else None
    if "category" in data and data["category"]:
        album.category = data["category"].strip()[:64]
    if "event_date" in data:
        album.event_date = data["event_date"]
    if "location_label" in data:
        album.location_label = data["location_label"].strip() if data["location_label"] else None
    if "tags" in data:
        album.tags = normalize_tags(data["tags"])
    if "is_favorite" in data and data["is_favorite"] is not None:
        album.is_favorite = bool(data["is_favorite"])
    if data.get("clear_cover"):
        album.cover_media_id = None
    elif "cover_media_id" in data and data["cover_media_id"] is not None:
        exists = (
            db.query(MediaItem.id)
            .filter(
                MediaItem.id == data["cover_media_id"],
                MediaItem.user_id == user.id,
                MediaItem.deleted_at.is_(None),
            )
            .first()
        )
        if not exists:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cover media item not found.")
        album.cover_media_id = data["cover_media_id"]

    album.updated_at = utcnow()
    db.commit()
    db.refresh(album)
    return serialize_album(db, album)


@router.delete("/{album_id}", response_model=MessageResponse)
def trash_album(
    album_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Soft-delete album ONLY. Never deletes the original media items inside it."""
    album = _get_user_album(db, user.id, album_id)
    album.deleted_at = utcnow()
    log_activity(
        db,
        user_id=user.id,
        action="album.trashed",
        entity_type="album",
        entity_id=str(album.id),
        summary=f"Moved album “{album.title}” to trash (media kept)",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Album moved to trash. All original photos and videos remain safely in your archive.")


@router.post("/{album_id}/media", response_model=AlbumResponse)
def add_media_to_album(
    album_id: uuid.UUID,
    payload: AlbumAddMediaRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlbumResponse:
    album = _get_user_album(db, user.id, album_id)
    valid_media = (
        db.query(MediaItem.id)
        .filter(
            MediaItem.user_id == user.id,
            MediaItem.id.in_(payload.media_ids),
            MediaItem.deleted_at.is_(None),
        )
        .all()
    )
    valid_ids = {row[0] for row in valid_media}
    if not valid_ids:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No valid media items found.")

    existing_ids = {
        row[0]
        for row in db.query(AlbumMedia.media_id)
        .filter(AlbumMedia.album_id == album.id)
        .all()
    }
    max_pos_row = (
        db.query(AlbumMedia.position)
        .filter(AlbumMedia.album_id == album.id)
        .order_by(AlbumMedia.position.desc())
        .first()
    )
    next_pos = (max_pos_row[0] + 1) if max_pos_row else 0

    for mid in payload.media_ids:
        if mid in valid_ids and mid not in existing_ids:
            db.add(AlbumMedia(album_id=album.id, media_id=mid, position=next_pos))
            existing_ids.add(mid)
            next_pos += 1

    album.updated_at = utcnow()
    db.commit()
    db.refresh(album)
    return serialize_album(db, album)


@router.delete("/{album_id}/media/{media_id}", response_model=MessageResponse)
def remove_media_from_album(
    album_id: uuid.UUID,
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Remove association between album and media item without deleting the original media."""
    album = _get_user_album(db, user.id, album_id)
    link = (
        db.query(AlbumMedia)
        .filter(AlbumMedia.album_id == album.id, AlbumMedia.media_id == media_id)
        .first()
    )
    if link is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item is not in this album.")
    db.delete(link)
    if album.cover_media_id == media_id:
        album.cover_media_id = None
    album.updated_at = utcnow()
    db.commit()
    return MessageResponse(message="Removed from album. Original file remains safe in your archive.")


@router.patch("/{album_id}/reorder", response_model=AlbumDetailResponse)
def reorder_album_media(
    album_id: uuid.UUID,
    payload: AlbumReorderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlbumDetailResponse:
    album = _get_user_album(db, user.id, album_id)
    links = db.query(AlbumMedia).filter(AlbumMedia.album_id == album.id).all()
    link_map = {link.media_id: link for link in links}

    pos = 0
    seen: set[uuid.UUID] = set()
    for mid in payload.media_ids:
        if mid in link_map and mid not in seen:
            link_map[mid].position = pos
            seen.add(mid)
            pos += 1

    # Preserve any links omitted from the payload at the end.
    for link in sorted(links, key=lambda l: l.position):
        if link.media_id not in seen:
            link.position = pos
            pos += 1

    album.updated_at = utcnow()
    db.commit()
    return get_album_detail(album_id, user, db)
