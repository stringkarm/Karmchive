import io
import time
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.security import HTTPAuthorizationCredentials
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from app.api.deps import bearer_scheme, get_client_ip, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import decode_token, ensure_utc, sign_resource_access, utcnow, verify_resource_signature
from app.core.storage import get_storage_provider
from app.models.archive import Album, MediaItem
from app.models.personal import Person, PersonAlbum, PersonMedia
from app.models.user import User, UserSession
from app.schemas.auth import MessageResponse
from app.schemas.personal import (
    ImportantDateItem,
    LinkIdsRequest,
    PersonCreateRequest,
    PersonDetailResponse,
    PersonResponse,
    PersonUpdateRequest,
)
from app.services.media_service import get_album_ids_map, normalize_tags, serialize_album, serialize_media
from app.services.user_service import log_activity

router = APIRouter(prefix="/people", tags=["People Archive"])
ALLOWED_AVATAR_FORMATS = {"JPEG": ("jpg", "image/jpeg"), "PNG": ("png", "image/png"), "WEBP": ("webp", "image/webp")}


def _person_avatar_url(person: Person) -> str | None:
    if not (person.avatar_thumb_key or person.avatar_storage_key):
        return None
    exp = int(time.time()) + get_settings().SIGNED_MEDIA_URL_TTL_SECONDS
    sig = sign_resource_access("person", person.id, person.user_id, "avatar", exp)
    return f"/api/v1/people/{person.id}/avatar?uid={person.user_id}&exp={exp}&sig={sig}"


def _cleanup_person_avatar(user: User, person: Person) -> None:
    storage = get_storage_provider()
    for bucket, key in (("originals", person.avatar_storage_key), ("thumbnails", person.avatar_thumb_key)):
        if key:
            try:
                storage.delete_object(bucket, key)  # type: ignore[arg-type]
            except Exception:
                pass
    user.storage_used_bytes = max(0, int(user.storage_used_bytes) - int(person.avatar_size_bytes or 0))
    person.avatar_storage_key = None
    person.avatar_thumb_key = None
    person.avatar_size_bytes = 0


def _serialize_person(db: Session, person: Person) -> PersonResponse:
    media_count = (
        db.query(PersonMedia.id)
        .join(MediaItem, PersonMedia.media_id == MediaItem.id)
        .filter(PersonMedia.person_id == person.id, MediaItem.deleted_at.is_(None))
        .count()
    )
    albums_count = (
        db.query(PersonAlbum.id)
        .join(Album, PersonAlbum.album_id == Album.id)
        .filter(PersonAlbum.person_id == person.id, Album.deleted_at.is_(None))
        .count()
    )
    avatar_url = _person_avatar_url(person)
    return PersonResponse(
        id=person.id,
        name=person.name,
        relationship_label=person.relationship_label,
        birthday=person.birthday,
        important_dates=[ImportantDateItem(**d) for d in (person.important_dates or [])],
        notes=person.notes,
        tags=list(person.tags or []),
        has_avatar=bool(avatar_url),
        avatar_url=avatar_url,
        is_favorite=bool(person.is_favorite),
        media_count=media_count,
        albums_count=albums_count,
        created_at=person.created_at,
        updated_at=person.updated_at,
    )


def _get_user_person(db: Session, user_id: uuid.UUID, person_id: uuid.UUID) -> Person:
    person = db.query(Person).filter(Person.id == person_id, Person.user_id == user_id).first()
    if person is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Person not found.")
    return person


@router.get("", response_model=list[PersonResponse])
def list_people(
    q: str | None = Query(default=None),
    relationship: str | None = Query(default=None),
    favorite: bool | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[PersonResponse]:
    rows = db.query(Person).filter(Person.user_id == user.id).all()
    if favorite is not None:
        rows = [p for p in rows if bool(p.is_favorite) == favorite]
    if relationship and relationship.strip().lower() != "all":
        rel = relationship.strip().lower()
        rows = [p for p in rows if (p.relationship_label or "").lower() == rel]
    if q and q.strip():
        term = q.strip().lower()
        rows = [
            p
            for p in rows
            if term in p.name.lower()
            or term in (p.relationship_label or "").lower()
            or term in (p.notes or "").lower()
            or any(term in t.lower() for t in (p.tags or []))
        ]
    rows.sort(key=lambda p: (not p.is_favorite, p.name.lower()))
    return [_serialize_person(db, p) for p in rows]


@router.post("", response_model=PersonResponse, status_code=status.HTTP_201_CREATED)
def create_person(
    payload: PersonCreateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PersonResponse:
    person = Person(
        user_id=user.id,
        name=payload.name.strip()[:160],
        relationship_label=payload.relationship_label.strip()[:80] if payload.relationship_label else None,
        birthday=payload.birthday,
        important_dates=[d.model_dump() for d in payload.important_dates],
        notes=payload.notes.strip() if payload.notes else None,
        tags=normalize_tags(payload.tags),
        is_favorite=payload.is_favorite,
    )
    db.add(person)
    db.flush()
    log_activity(
        db,
        user_id=user.id,
        action="person.created",
        entity_type="person",
        entity_id=str(person.id),
        summary=f"Added {person.name} to People archive",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(person)
    return _serialize_person(db, person)


@router.get("/{person_id}", response_model=PersonDetailResponse)
def get_person_detail(
    person_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PersonDetailResponse:
    person = _get_user_person(db, user.id, person_id)
    summary = _serialize_person(db, person)
    media_rows = (
        db.query(MediaItem)
        .join(PersonMedia, PersonMedia.media_id == MediaItem.id)
        .filter(PersonMedia.person_id == person.id, MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
        .all()
    )
    album_rows = (
        db.query(Album)
        .join(PersonAlbum, PersonAlbum.album_id == Album.id)
        .filter(PersonAlbum.person_id == person.id, Album.user_id == user.id, Album.deleted_at.is_(None))
        .all()
    )
    album_map = get_album_ids_map(db, [m.id for m in media_rows])
    return PersonDetailResponse(
        **summary.model_dump(),
        media=[serialize_media(m, album_ids=album_map.get(m.id, [])) for m in media_rows],
        albums=[serialize_album(db, a) for a in album_rows],
    )


@router.patch("/{person_id}", response_model=PersonResponse)
def update_person(
    person_id: uuid.UUID,
    payload: PersonUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PersonResponse:
    person = _get_user_person(db, user.id, person_id)
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"]:
        person.name = data["name"].strip()[:160]
    if "relationship_label" in data:
        person.relationship_label = data["relationship_label"].strip()[:80] if data["relationship_label"] else None
    if "birthday" in data:
        person.birthday = data["birthday"]
    if "important_dates" in data and data["important_dates"] is not None:
        person.important_dates = data["important_dates"]
    if "notes" in data:
        person.notes = data["notes"].strip() if data["notes"] else None
    if "tags" in data:
        person.tags = normalize_tags(data["tags"])
    if "is_favorite" in data and data["is_favorite"] is not None:
        person.is_favorite = bool(data["is_favorite"])
    person.updated_at = utcnow()
    db.commit()
    db.refresh(person)
    return _serialize_person(db, person)


@router.delete("/{person_id}", response_model=MessageResponse)
def delete_person(
    person_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    person = _get_user_person(db, user.id, person_id)
    _cleanup_person_avatar(user, person)
    db.delete(person)
    db.commit()
    return MessageResponse(message="Person profile removed. Associated media remains safe.")


@router.post("/{person_id}/avatar", response_model=PersonResponse)
async def upload_person_avatar(
    person_id: uuid.UUID,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PersonResponse:
    person = _get_user_person(db, user.id, person_id)
    raw = await file.read()
    if not raw or len(raw) > get_settings().MAX_AVATAR_SIZE_BYTES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Image must be non-empty and under 5 MB.")
    try:
        with Image.open(io.BytesIO(raw)) as img:
            fmt = (img.format or "").upper()
            if fmt not in ALLOWED_AVATAR_FORMATS:
                raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Use JPG, PNG, or WEBP.")
            ext, ctype = ALLOWED_AVATAR_FORMATS[fmt]
            oriented = ImageOps.exif_transpose(img)
            if oriented.mode not in ("RGB", "RGBA"):
                oriented = oriented.convert("RGB")
            orig_buf = io.BytesIO()
            if fmt == "JPEG" and oriented.mode == "RGBA":
                oriented = oriented.convert("RGB")
            oriented.save(orig_buf, format=fmt)
            orig_bytes = orig_buf.getvalue()

            thumb_buf = io.BytesIO()
            ImageOps.fit(oriented.convert("RGB"), (256, 256), method=Image.Resampling.LANCZOS).save(
                thumb_buf, format="WEBP", quality=84
            )
            thumb_bytes = thumb_buf.getvalue()
    except UnidentifiedImageError:
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Invalid image file.")

    storage = get_storage_provider()
    fid = uuid.uuid4().hex
    orig_key = f"{user.id}/people/{person.id}/{fid}.{ext}"
    thumb_key = f"{user.id}/people/{person.id}/{fid}.webp"
    storage.put_object("originals", orig_key, orig_bytes, ctype)
    storage.put_object("thumbnails", thumb_key, thumb_bytes, "image/webp")

    _cleanup_person_avatar(user, person)
    total = len(orig_bytes) + len(thumb_bytes)
    person.avatar_storage_key = orig_key
    person.avatar_thumb_key = thumb_key
    person.avatar_size_bytes = total
    user.storage_used_bytes = int(user.storage_used_bytes) + total
    db.commit()
    db.refresh(person)
    return _serialize_person(db, person)


@router.get("/{person_id}/avatar")
def get_person_avatar(
    person_id: uuid.UUID,
    uid: str | None = Query(default=None),
    exp: int | None = Query(default=None),
    sig: str | None = Query(default=None),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> Response:
    owner_id: uuid.UUID | None = None
    if credentials and credentials.scheme.lower() == "bearer":
        try:
            payload = decode_token(credentials.credentials, expected_type="access")
            user_id = uuid.UUID(str(payload["sub"]))
            session = db.get(UserSession, uuid.UUID(str(payload["sid"])))
            if session and session.user_id == user_id and session.revoked_at is None and ensure_utc(session.expires_at) > utcnow():
                owner_id = user_id
        except Exception:
            owner_id = None
    elif uid and exp is not None and sig:
        try:
            u = uuid.UUID(uid)
            if verify_resource_signature("person", person_id, u, "avatar", exp, sig):
                owner_id = u
        except ValueError:
            owner_id = None
    if owner_id is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")

    person = _get_user_person(db, owner_id, person_id)
    key = person.avatar_thumb_key or person.avatar_storage_key
    bucket = "thumbnails" if person.avatar_thumb_key else "originals"
    if not key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No avatar set.")
    data, ctype = get_storage_provider().get_object(bucket, key)  # type: ignore[arg-type]
    return Response(content=data, media_type=ctype, headers={"Cache-Control": "private, max-age=300"})


@router.post("/{person_id}/media", response_model=MessageResponse)
def link_person_media(
    person_id: uuid.UUID,
    payload: LinkIdsRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    person = _get_user_person(db, user.id, person_id)
    valid = {
        r[0]
        for r in db.query(MediaItem.id)
        .filter(MediaItem.user_id == user.id, MediaItem.id.in_(payload.ids), MediaItem.deleted_at.is_(None))
        .all()
    }
    existing = {r[0] for r in db.query(PersonMedia.media_id).filter(PersonMedia.person_id == person.id).all()}
    for mid in valid:
        if mid not in existing:
            db.add(PersonMedia(person_id=person.id, media_id=mid))
    db.commit()
    return MessageResponse(message="Linked media updated.")


@router.delete("/{person_id}/media/{media_id}", response_model=MessageResponse)
def unlink_person_media(
    person_id: uuid.UUID,
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    person = _get_user_person(db, user.id, person_id)
    link = db.query(PersonMedia).filter(PersonMedia.person_id == person.id, PersonMedia.media_id == media_id).first()
    if link:
        db.delete(link)
        db.commit()
    return MessageResponse(message="Unlinked from person.")


@router.post("/{person_id}/albums", response_model=MessageResponse)
def link_person_albums(
    person_id: uuid.UUID,
    payload: LinkIdsRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    person = _get_user_person(db, user.id, person_id)
    valid = {
        r[0]
        for r in db.query(Album.id)
        .filter(Album.user_id == user.id, Album.id.in_(payload.ids), Album.deleted_at.is_(None))
        .all()
    }
    existing = {r[0] for r in db.query(PersonAlbum.album_id).filter(PersonAlbum.person_id == person.id).all()}
    for aid in valid:
        if aid not in existing:
            db.add(PersonAlbum(person_id=person.id, album_id=aid))
    db.commit()
    return MessageResponse(message="Linked albums updated.")


@router.delete("/{person_id}/albums/{album_id}", response_model=MessageResponse)
def unlink_person_album(
    person_id: uuid.UUID,
    album_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    person = _get_user_person(db, user.id, person_id)
    link = db.query(PersonAlbum).filter(PersonAlbum.person_id == person.id, PersonAlbum.album_id == album_id).first()
    if link:
        db.delete(link)
        db.commit()
    return MessageResponse(message="Unlinked album from person.")
