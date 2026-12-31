import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import utcnow
from app.models.archive import MediaItem
from app.models.personal import PlaceMedia, SavedPlace
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.personal import (
    LinkIdsRequest,
    PlaceCreateRequest,
    PlaceDetailResponse,
    PlaceListResponse,
    PlaceResponse,
    PlaceUpdateRequest,
)
from app.services.media_service import build_signed_media_url, get_album_ids_map, normalize_tags, serialize_media
from app.services.user_service import log_activity

router = APIRouter(prefix="/places", tags=["Places & Locations"])


def _serialize_place(db: Session, place: SavedPlace) -> PlaceResponse:
    linked = (
        db.query(MediaItem)
        .join(PlaceMedia, PlaceMedia.media_id == MediaItem.id)
        .filter(PlaceMedia.place_id == place.id, MediaItem.user_id == place.user_id, MediaItem.deleted_at.is_(None))
        .all()
    )
    cover_url = None
    for m in linked:
        if m.thumbnail_key:
            cover_url = build_signed_media_url(m.id, m.user_id, "thumbnail")
            break
    return PlaceResponse(
        id=place.id,
        name=place.name,
        description=place.description,
        address_label=place.address_label,
        latitude=place.latitude,
        longitude=place.longitude,
        has_visited=bool(place.has_visited),
        visited_date=place.visited_date,
        travel_notes=place.travel_notes,
        travel_collection=place.travel_collection,
        tags=list(place.tags or []),
        is_favorite=bool(place.is_favorite),
        media_count=len(linked),
        cover_url=cover_url,
        created_at=place.created_at,
        updated_at=place.updated_at,
    )


def _get_user_place(db: Session, user_id: uuid.UUID, place_id: uuid.UUID) -> SavedPlace:
    place = db.query(SavedPlace).filter(SavedPlace.id == place_id, SavedPlace.user_id == user_id).first()
    if place is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Place not found.")
    return place


@router.get("", response_model=PlaceListResponse)
def list_places(
    q: str | None = Query(default=None),
    visited: bool | None = Query(default=None),
    collection: str | None = Query(default=None),
    favorite: bool | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PlaceListResponse:
    rows = db.query(SavedPlace).filter(SavedPlace.user_id == user.id).all()
    collections = sorted({r.travel_collection for r in rows if r.travel_collection}, key=str.lower)

    filtered = list(rows)
    if visited is not None:
        filtered = [p for p in filtered if bool(p.has_visited) == visited]
    if favorite is not None:
        filtered = [p for p in filtered if bool(p.is_favorite) == favorite]
    if collection and collection.strip().lower() != "all":
        col = collection.strip().lower()
        filtered = [p for p in filtered if (p.travel_collection or "").lower() == col]
    if date_from:
        filtered = [p for p in filtered if p.visited_date and p.visited_date >= date_from]
    if date_to:
        filtered = [p for p in filtered if p.visited_date and p.visited_date <= date_to]
    if q and q.strip():
        term = q.strip().lower()
        filtered = [
            p
            for p in filtered
            if term in p.name.lower()
            or term in (p.address_label or "").lower()
            or term in (p.description or "").lower()
            or term in (p.travel_collection or "").lower()
            or term in (p.travel_notes or "").lower()
            or any(term in t.lower() for t in (p.tags or []))
        ]

    filtered.sort(key=lambda p: (not p.is_favorite, p.name.lower()))
    return PlaceListResponse(
        items=[_serialize_place(db, p) for p in filtered],
        collections=collections,
    )


@router.post("", response_model=PlaceResponse, status_code=status.HTTP_201_CREATED)
def create_place(
    payload: PlaceCreateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PlaceResponse:
    place = SavedPlace(
        user_id=user.id,
        name=payload.name.strip()[:200],
        description=payload.description.strip() if payload.description else None,
        address_label=payload.address_label.strip()[:255] if payload.address_label else None,
        latitude=payload.latitude,
        longitude=payload.longitude,
        # Strictly honor explicit user flag; never assume visited.
        has_visited=bool(payload.has_visited),
        visited_date=payload.visited_date if payload.has_visited else None,
        travel_notes=payload.travel_notes.strip() if payload.travel_notes else None,
        travel_collection=payload.travel_collection.strip()[:120] if payload.travel_collection else None,
        tags=normalize_tags(payload.tags),
        is_favorite=payload.is_favorite,
    )
    db.add(place)
    db.flush()
    log_activity(
        db,
        user_id=user.id,
        action="place.saved",
        entity_type="place",
        entity_id=str(place.id),
        summary=f"Saved place “{place.name}”",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(place)
    return _serialize_place(db, place)


@router.get("/{place_id}", response_model=PlaceDetailResponse)
def get_place_detail(
    place_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PlaceDetailResponse:
    place = _get_user_place(db, user.id, place_id)
    summary = _serialize_place(db, place)
    media_rows = (
        db.query(MediaItem)
        .join(PlaceMedia, PlaceMedia.media_id == MediaItem.id)
        .filter(PlaceMedia.place_id == place.id, MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .all()
    )
    album_map = get_album_ids_map(db, [m.id for m in media_rows])
    return PlaceDetailResponse(
        **summary.model_dump(),
        media=[serialize_media(m, album_ids=album_map.get(m.id, [])) for m in media_rows],
    )


@router.patch("/{place_id}", response_model=PlaceResponse)
def update_place(
    place_id: uuid.UUID,
    payload: PlaceUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PlaceResponse:
    place = _get_user_place(db, user.id, place_id)
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"]:
        place.name = data["name"].strip()[:200]
    for f in ("description", "address_label", "travel_notes", "travel_collection"):
        if f in data:
            val = data[f]
            setattr(place, f, val.strip() if isinstance(val, str) and val.strip() else None)
    for f in ("latitude", "longitude", "visited_date", "has_visited", "is_favorite"):
        if f in data:
            setattr(place, f, data[f])
    if not place.has_visited:
        place.visited_date = None
    if "tags" in data:
        place.tags = normalize_tags(data["tags"])
    place.updated_at = utcnow()
    db.commit()
    db.refresh(place)
    return _serialize_place(db, place)


@router.delete("/{place_id}", response_model=MessageResponse)
def delete_place(
    place_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    place = _get_user_place(db, user.id, place_id)
    db.delete(place)
    db.commit()
    return MessageResponse(message="Location deleted. Linked photos and videos remain safe.")


@router.post("/{place_id}/media", response_model=MessageResponse)
def link_place_media(
    place_id: uuid.UUID,
    payload: LinkIdsRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    place = _get_user_place(db, user.id, place_id)
    valid = {
        r[0]
        for r in db.query(MediaItem.id)
        .filter(MediaItem.user_id == user.id, MediaItem.id.in_(payload.ids), MediaItem.deleted_at.is_(None))
        .all()
    }
    existing = {r[0] for r in db.query(PlaceMedia.media_id).filter(PlaceMedia.place_id == place.id).all()}
    for mid in valid:
        if mid not in existing:
            db.add(PlaceMedia(place_id=place.id, media_id=mid))
    db.commit()
    return MessageResponse(message="Linked media updated.")


@router.delete("/{place_id}/media/{media_id}", response_model=MessageResponse)
def unlink_place_media(
    place_id: uuid.UUID,
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    place = _get_user_place(db, user.id, place_id)
    link = db.query(PlaceMedia).filter(PlaceMedia.place_id == place.id, PlaceMedia.media_id == media_id).first()
    if link:
        db.delete(link)
        db.commit()
    return MessageResponse(message="Unlinked media from location.")
