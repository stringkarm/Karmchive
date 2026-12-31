import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.security import ensure_utc, utcnow
from app.models.collaboration import Notification
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.collaboration import NotificationListResponse, NotificationResponse
from app.services.notification_service import sync_user_notifications

router = APIRouter(prefix="/notifications", tags=["Notifications"])


def _serialize(n: Notification) -> NotificationResponse:
    return NotificationResponse(
        id=n.id,
        category=n.category,  # type: ignore[arg-type]
        title=n.title,
        message=n.message,
        action_url=n.action_url,
        is_read=bool(n.is_read),
        read_at=ensure_utc(n.read_at) if n.read_at else None,
        created_at=ensure_utc(n.created_at),
    )


@router.get("", response_model=NotificationListResponse)
def list_notifications(
    unread_only: bool = Query(default=False),
    category: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationListResponse:
    sync_user_notifications(db, user)

    base_q = db.query(Notification).filter(Notification.user_id == user.id)
    unread_count = base_q.filter(Notification.is_read.is_(False)).count()
    total = base_q.count()

    q = base_q
    if unread_only:
        q = q.filter(Notification.is_read.is_(False))
    if category and category.strip() and category.strip().lower() != "all":
        q = q.filter(Notification.category == category.strip())

    rows = q.order_by(Notification.created_at.desc()).limit(limit).all()
    return NotificationListResponse(
        items=[_serialize(r) for r in rows],
        unread_count=unread_count,
        total=total,
    )


@router.post("/{notification_id}/read", response_model=NotificationResponse)
def mark_notification_read(
    notification_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationResponse:
    n = (
        db.query(Notification)
        .filter(Notification.id == notification_id, Notification.user_id == user.id)
        .first()
    )
    if not n:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    if not n.is_read:
        n.is_read = True
        n.read_at = utcnow()
        db.commit()
        db.refresh(n)
    return _serialize(n)


@router.post("/read-all", response_model=MessageResponse)
def mark_all_notifications_read(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    now = utcnow()
    rows = (
        db.query(Notification)
        .filter(Notification.user_id == user.id, Notification.is_read.is_(False))
        .all()
    )
    for n in rows:
        n.is_read = True
        n.read_at = now
    db.commit()
    return MessageResponse(message=f"Marked {len(rows)} notification(s) as read.")


@router.delete("/{notification_id}", response_model=MessageResponse)
def dismiss_notification(
    notification_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    n = (
        db.query(Notification)
        .filter(Notification.id == notification_id, Notification.user_id == user.id)
        .first()
    )
    if not n:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    db.delete(n)
    db.commit()
    return MessageResponse(message="Notification dismissed.")
