import io
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from app.api.deps import AuthContext, get_client_ip, get_current_auth_context, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import hash_password, utcnow, validate_password_strength, verify_password
from app.core.storage import get_storage_provider
from app.models.archive import MediaItem
from app.models.backup import BackupJob
from app.models.personal import DocumentItem, Person
from app.models.user import ActivityLog, User, UserSession
from app.services.media_service import delete_media_files
from app.schemas.auth import MessageResponse
from app.schemas.user import (
    ActivityLogResponse,
    ChangePasswordRequest,
    DeleteAccountRequest,
    UpdatePreferencesRequest,
    UpdateProfileRequest,
    UserResponse,
)
from app.services.user_service import log_activity, serialize_user

router = APIRouter(prefix="/users", tags=["Users"])

ALLOWED_AVATAR_FORMATS = {"JPEG": ("jpg", "image/jpeg"), "PNG": ("png", "image/png"), "WEBP": ("webp", "image/webp")}


def _cleanup_avatar_objects(user: User) -> None:
    storage = get_storage_provider()
    profile = user.profile
    if profile.avatar_storage_key:
        try:
            storage.delete_object("originals", profile.avatar_storage_key)
        except Exception:
            pass
    if profile.avatar_thumb_key:
        try:
            storage.delete_object("thumbnails", profile.avatar_thumb_key)
        except Exception:
            pass
    previous_bytes = max(0, int(profile.avatar_size_bytes or 0))
    user.storage_used_bytes = max(0, int(user.storage_used_bytes) - previous_bytes)
    profile.avatar_storage_key = None
    profile.avatar_thumb_key = None
    profile.avatar_size_bytes = 0


@router.get("/me", response_model=UserResponse)
def get_me(user: User = Depends(get_current_user)) -> UserResponse:
    return serialize_user(user)


@router.patch("/me/profile", response_model=UserResponse)
def update_profile(
    payload: UpdateProfileRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    profile = user.profile
    data = payload.model_dump(exclude_unset=True)
    if "display_name" in data:
        cleaned = (data["display_name"] or "").strip()
        if not cleaned:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Display name cannot be empty.",
            )
        profile.display_name = cleaned
    if "bio" in data:
        profile.bio = data["bio"].strip() if data["bio"] else None
    if "birthday" in data:
        profile.birthday = data["birthday"]
    if "location_label" in data:
        profile.location_label = data["location_label"].strip() if data["location_label"] else None

    log_activity(
        db,
        user_id=user.id,
        action="profile.updated",
        entity_type="profile",
        entity_id=str(profile.id),
        summary="Updated profile information",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(user)
    return serialize_user(user)


@router.patch("/me/preferences", response_model=UserResponse)
def update_preferences(
    payload: UpdatePreferencesRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    prefs = user.preferences
    data = payload.model_dump(exclude_unset=True)

    if "timezone" in data and data["timezone"]:
        try:
            ZoneInfo(data["timezone"])
        except ZoneInfoNotFoundError:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid timezone identifier.",
            )
        prefs.timezone = data["timezone"]

    for field in (
        "theme",
        "accent_color",
        "layout_density",
        "language",
        "date_format",
        "time_format",
        "archive_default_private",
        "location_tracking_enabled",
    ):
        if field in data and data[field] is not None:
            setattr(prefs, field, data[field])

    if "notification_preferences" in data and data["notification_preferences"] is not None:
        merged = dict(prefs.notification_preferences or {})
        merged.update(data["notification_preferences"])
        prefs.notification_preferences = merged

    log_activity(
        db,
        user_id=user.id,
        action="preferences.updated",
        entity_type="preferences",
        entity_id=str(prefs.id),
        summary="Updated archive preferences",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(user)
    return serialize_user(user)


@router.post("/me/avatar", response_model=UserResponse)
async def upload_avatar(
    request: Request,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    settings = get_settings()
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")
    if len(raw_bytes) > settings.MAX_AVATAR_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Profile photo must be 5 MB or smaller.",
        )

    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img_format = (img.format or "").upper()
            if img_format not in ALLOWED_AVATAR_FORMATS:
                raise HTTPException(
                    status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                    detail="Only JPG, PNG, and WEBP profile photos are supported.",
                )
            ext, content_type = ALLOWED_AVATAR_FORMATS[img_format]
            normalized = ImageOps.exif_transpose(img)
            if normalized.mode not in ("RGB", "RGBA"):
                normalized = normalized.convert("RGB")

            # Re-encode original without EXIF metadata for privacy while preserving quality.
            orig_buf = io.BytesIO()
            save_kwargs = {"quality": 92} if img_format in ("JPEG", "WEBP") else {}
            if img_format == "JPEG" and normalized.mode == "RGBA":
                normalized = normalized.convert("RGB")
            normalized.save(orig_buf, format=img_format, **save_kwargs)
            orig_bytes = orig_buf.getvalue()

            # Build separate optimized 256x256 WebP thumbnail.
            thumb_img = ImageOps.fit(normalized.convert("RGB"), (256, 256), method=Image.Resampling.LANCZOS)
            thumb_buf = io.BytesIO()
            thumb_img.save(thumb_buf, format="WEBP", quality=84)
            thumb_bytes = thumb_buf.getvalue()
    except UnidentifiedImageError:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="File is not a valid image.",
        )

    storage = get_storage_provider()
    file_id = uuid.uuid4().hex
    orig_key = f"{user.id}/avatar/{file_id}.{ext}"
    thumb_key = f"{user.id}/avatar/{file_id}.webp"

    storage.put_object("originals", orig_key, orig_bytes, content_type)
    storage.put_object("thumbnails", thumb_key, thumb_bytes, "image/webp")

    # Remove previous avatar after new files are safely written.
    _cleanup_avatar_objects(user)

    total_new_bytes = len(orig_bytes) + len(thumb_bytes)
    user.profile.avatar_storage_key = orig_key
    user.profile.avatar_thumb_key = thumb_key
    user.profile.avatar_size_bytes = total_new_bytes
    user.storage_used_bytes = int(user.storage_used_bytes) + total_new_bytes

    log_activity(
        db,
        user_id=user.id,
        action="profile.avatar_updated",
        entity_type="profile",
        entity_id=str(user.profile.id),
        summary="Updated profile picture",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(user)
    return serialize_user(user)


@router.get("/me/avatar")
def get_avatar(
    variant: str = Query(default="thumb", pattern="^(thumb|original)$"),
    user: User = Depends(get_current_user),
) -> Response:
    profile = user.profile
    if variant == "original" and profile.avatar_storage_key:
        bucket_kind = "originals"
        key = profile.avatar_storage_key
    elif profile.avatar_thumb_key:
        bucket_kind = "thumbnails"
        key = profile.avatar_thumb_key
    elif profile.avatar_storage_key:
        bucket_kind = "originals"
        key = profile.avatar_storage_key
    else:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No profile photo set.")

    storage = get_storage_provider()
    try:
        data, content_type = storage.get_object(bucket_kind, key)
    except FileNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile photo file not found.")

    return Response(
        content=data,
        media_type=content_type,
        headers={"Cache-Control": "private, max-age=300"},
    )


@router.delete("/me/avatar", response_model=UserResponse)
def delete_avatar(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    _cleanup_avatar_objects(user)
    log_activity(
        db,
        user_id=user.id,
        action="profile.avatar_removed",
        entity_type="profile",
        entity_id=str(user.profile.id),
        summary="Removed profile picture",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(user)
    return serialize_user(user)


@router.post("/me/change-password", response_model=MessageResponse)
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> MessageResponse:
    if not verify_password(payload.current_password, auth.user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Current password is incorrect.")

    pw_errors = validate_password_strength(payload.new_password)
    if pw_errors:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=" ".join(pw_errors))

    auth.user.password_hash = hash_password(payload.new_password)

    if payload.revoke_other_sessions:
        now = utcnow()
        others = (
            db.query(UserSession)
            .filter(
                UserSession.user_id == auth.user.id,
                UserSession.id != auth.session.id,
                UserSession.revoked_at.is_(None),
            )
            .all()
        )
        for sess in others:
            sess.revoked_at = now

    log_activity(
        db,
        user_id=auth.user.id,
        action="security.password_changed",
        entity_type="user",
        entity_id=str(auth.user.id),
        summary="Changed account password",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Password updated successfully.")


@router.delete("/me", response_model=MessageResponse)
def delete_account(
    payload: DeleteAccountRequest,
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> MessageResponse:
    if not verify_password(payload.password, auth.user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect password.")

    _cleanup_avatar_objects(auth.user)
    user_media = db.query(MediaItem).filter(MediaItem.user_id == auth.user.id).all()
    for media_item in user_media:
        delete_media_files(media_item)
    storage = get_storage_provider()
    for doc in db.query(DocumentItem).filter(DocumentItem.user_id == auth.user.id).all():
        try:
            storage.delete_object("originals", doc.storage_key)
        except Exception:
            pass
    for person in db.query(Person).filter(Person.user_id == auth.user.id).all():
        if person.avatar_storage_key:
            try:
                storage.delete_object("originals", person.avatar_storage_key)
            except Exception:
                pass
        if person.avatar_thumb_key:
            try:
                storage.delete_object("thumbnails", person.avatar_thumb_key)
            except Exception:
                pass
    for job in db.query(BackupJob).filter(BackupJob.user_id == auth.user.id).all():
        if job.storage_key:
            try:
                storage.delete_object("originals", job.storage_key)
            except Exception:
                pass
    db.delete(auth.user)
    db.commit()
    return MessageResponse(message="Your KARMCHIVE account and associated data have been permanently deleted.")


@router.get("/me/activity", response_model=list[ActivityLogResponse])
def get_my_activity(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ActivityLogResponse]:
    rows = (
        db.query(ActivityLog)
        .filter(ActivityLog.user_id == user.id)
        .order_by(ActivityLog.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [ActivityLogResponse.model_validate(row) for row in rows]
