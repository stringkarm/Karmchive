import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import require_admin
from app.core.database import get_db
from app.core.security import utcnow
from app.core.storage import get_storage_provider
from app.models.archive import Album, MediaItem
from app.models.user import User, UserSession

router = APIRouter(prefix="/admin", tags=["Administration"])


class AdminUserUpdate(BaseModel):
    is_active: bool | None = None
    role: Literal["user", "admin"] | None = None
    storage_quota_bytes: int | None = Field(default=None, gt=0)


def _count(db: Session, column: Any, *filters: Any) -> int:
    return int(db.query(func.count(column)).filter(*filters).scalar() or 0)


@router.get("/overview")
def admin_overview(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    """Aggregate platform statistics only. Never exposes private user content or vault data."""
    now = utcnow()
    total_users = db.query(func.count(User.id)).scalar() or 0
    active_users = db.query(func.count(User.id)).filter(User.is_active.is_(True)).scalar() or 0
    admin_users = db.query(func.count(User.id)).filter(User.role == "admin").scalar() or 0
    active_sessions = (
        db.query(func.count(UserSession.id))
        .filter(UserSession.revoked_at.is_(None), UserSession.expires_at > now)
        .scalar()
        or 0
    )
    total_storage_used = db.query(func.coalesce(func.sum(User.storage_used_bytes), 0)).scalar() or 0
    total_quota = db.query(func.coalesce(func.sum(User.storage_quota_bytes), 0)).scalar() or 0

    return {
        "total_users": int(total_users),
        "active_users": int(active_users),
        "admin_users": int(admin_users),
        "active_sessions": int(active_sessions),
        "total_storage_used_bytes": int(total_storage_used),
        "total_storage_quota_bytes": int(total_quota),
        "total_photos": _count(db, MediaItem.id, MediaItem.media_type == "photo", MediaItem.deleted_at.is_(None)),
        "total_videos": _count(db, MediaItem.id, MediaItem.media_type == "video", MediaItem.deleted_at.is_(None)),
        "total_albums": _count(db, Album.id, Album.deleted_at.is_(None)),
    }


@router.get("/users")
def admin_list_users(
    q: str = Query(default="", max_length=120),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """Account-level metadata only. No titles, captions, notes, or vault data."""
    query = db.query(User)
    if q.strip():
        query = query.filter(User.email.ilike(f"%{q.strip()}%"))
    users = query.order_by(User.created_at.desc()).limit(500).all()
    ids = [u.id for u in users]
    media_counts: dict[uuid.UUID, int] = {}
    if ids:
        rows = (
            db.query(MediaItem.user_id, func.count(MediaItem.id))
            .filter(MediaItem.user_id.in_(ids), MediaItem.deleted_at.is_(None))
            .group_by(MediaItem.user_id)
            .all()
        )
        media_counts = {uid: int(c) for uid, c in rows}
    return [
        {
            "id": str(u.id),
            "email": u.email,
            "role": u.role,
            "is_active": u.is_active,
            "email_verified": u.email_verified,
            "totp_enabled": u.totp_enabled,
            "storage_used_bytes": int(u.storage_used_bytes),
            "storage_quota_bytes": int(u.storage_quota_bytes),
            "media_count": media_counts.get(u.id, 0),
            "created_at": u.created_at.isoformat() if u.created_at else None,
        }
        for u in users
    ]


@router.patch("/users/{user_id}")
def admin_update_user(
    user_id: uuid.UUID,
    payload: AdminUserUpdate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    if target.id == admin.id and (payload.is_active is False or payload.role == "user"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot deactivate or demote your own administrator account.",
        )
    if payload.is_active is not None:
        target.is_active = payload.is_active
        if payload.is_active is False:
            now = utcnow()
            for sess in db.query(UserSession).filter(
                UserSession.user_id == target.id, UserSession.revoked_at.is_(None)
            ):
                sess.revoked_at = now
    if payload.role is not None:
        target.role = payload.role
    if payload.storage_quota_bytes is not None:
        target.storage_quota_bytes = payload.storage_quota_bytes
    db.commit()
    return {"message": "User updated."}


@router.post("/users/{user_id}/revoke-sessions")
def admin_revoke_sessions(
    user_id: uuid.UUID,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    if db.get(User, user_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    now = utcnow()
    for sess in db.query(UserSession).filter(
        UserSession.user_id == user_id, UserSession.revoked_at.is_(None)
    ):
        sess.revoked_at = now
    db.commit()
    return {"message": "All sessions revoked."}


@router.get("/storage-health")
def admin_storage_health(_admin: User = Depends(require_admin)) -> dict[str, Any]:
    """Round-trip write/read/delete probe against the configured object storage."""
    storage = get_storage_provider()
    key = f"_healthcheck/{uuid.uuid4()}.txt"
    result: dict[str, Any] = {"provider": type(storage).__name__, "write": None, "read": None, "delete": None}
    payload = b"karmchive-healthcheck"
    try:
        storage.put_object("thumbnails", key, payload, "text/plain")
        result["write"] = "ok"
    except Exception as exc:  # noqa: BLE001
        result["write"] = f"{type(exc).__name__}: {exc}"[:300]
        return result
    try:
        data, _ = storage.get_object("thumbnails", key)
        result["read"] = "ok" if data == payload else "mismatch"
    except Exception as exc:  # noqa: BLE001
        result["read"] = f"{type(exc).__name__}: {exc}"[:300]
    try:
        storage.delete_object("thumbnails", key)
        result["delete"] = "ok"
    except Exception as exc:  # noqa: BLE001
        result["delete"] = f"{type(exc).__name__}: {exc}"[:300]
    return result
