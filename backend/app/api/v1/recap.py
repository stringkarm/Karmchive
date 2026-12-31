import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import ensure_utc, generate_opaque_token, utcnow
from app.models.recap import RecapSnapshot
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.recap import (
    RecapGenerateRequest,
    RecapResponse,
    RecapShareRequest,
    SharedRecapResponse,
)
from app.services.memory_service import get_user_tz
from app.services.recap_service import (
    compute_recap_payload,
    resolve_period_bounds,
    serialize_recap,
    serialize_shared_recap,
)
from app.services.user_service import log_activity

router = APIRouter(prefix="/recaps", tags=["KARMCHIVE Recap"])


def _get_owned_recap(db: Session, user: User, recap_id: uuid.UUID) -> RecapSnapshot:
    snap = (
        db.query(RecapSnapshot)
        .filter(RecapSnapshot.id == recap_id, RecapSnapshot.user_id == user.id)
        .first()
    )
    if not snap:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recap not found.")
    return snap


@router.get("", response_model=list[RecapResponse])
def list_recaps(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RecapResponse]:
    snaps = (
        db.query(RecapSnapshot)
        .filter(RecapSnapshot.user_id == user.id)
        .order_by(RecapSnapshot.start_date.desc(), RecapSnapshot.generated_at.desc())
        .all()
    )
    return [serialize_recap(db, s) for s in snaps]


@router.post("/generate", response_model=RecapResponse, status_code=status.HTTP_201_CREATED)
def generate_recap(
    body: RecapGenerateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecapResponse:
    tz = get_user_tz(user)
    start_date, end_date, title = resolve_period_bounds(body, tz)
    payload = compute_recap_payload(db, user, start_date, end_date)
    now = utcnow()

    existing = (
        db.query(RecapSnapshot)
        .filter(
            RecapSnapshot.user_id == user.id,
            RecapSnapshot.period_type == body.period_type,
            RecapSnapshot.start_date == start_date,
            RecapSnapshot.end_date == end_date,
        )
        .first()
    )
    if existing:
        existing.title = title
        existing.payload_json = payload
        existing.generated_at = now
        snap = existing
    else:
        snap = RecapSnapshot(
            user_id=user.id,
            period_type=body.period_type,
            title=title,
            start_date=start_date,
            end_date=end_date,
            payload_json=payload,
            generated_at=now,
        )
        db.add(snap)

    db.flush()
    log_activity(
        db,
        user_id=user.id,
        action="recap.generated",
        summary=f"Generated {body.period_type} recap: {title}",
        entity_type="recap",
        entity_id=str(snap.id),
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(snap)
    return serialize_recap(db, snap)


@router.get("/shared/{share_token}", response_model=SharedRecapResponse)
def get_shared_recap(
    share_token: str,
    response: Response,
    db: Session = Depends(get_db),
) -> SharedRecapResponse:
    response.headers["Cache-Control"] = "no-store"
    snap = db.query(RecapSnapshot).filter(RecapSnapshot.share_token == share_token).first()
    if not snap:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared recap not found or revoked.")
    if snap.share_expires_at and ensure_utc(snap.share_expires_at) <= utcnow():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This shared recap link has expired.")
    owner = db.query(User).filter(User.id == snap.user_id).first()
    if not owner or not owner.is_active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared recap not available.")
    return serialize_shared_recap(db, snap, owner)


@router.get("/{recap_id}", response_model=RecapResponse)
def get_recap(
    recap_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecapResponse:
    snap = _get_owned_recap(db, user, recap_id)
    return serialize_recap(db, snap)


@router.post("/{recap_id}/regenerate", response_model=RecapResponse)
def regenerate_recap(
    recap_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecapResponse:
    snap = _get_owned_recap(db, user, recap_id)
    snap.payload_json = compute_recap_payload(db, user, snap.start_date, snap.end_date)
    snap.generated_at = utcnow()
    log_activity(
        db,
        user_id=user.id,
        action="recap.regenerated",
        summary=f"Regenerated recap: {snap.title}",
        entity_type="recap",
        entity_id=str(snap.id),
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(snap)
    return serialize_recap(db, snap)


@router.post("/{recap_id}/share", response_model=RecapResponse)
def share_recap(
    recap_id: uuid.UUID,
    body: RecapShareRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecapResponse:
    snap = _get_owned_recap(db, user, recap_id)
    if not snap.share_token:
        snap.share_token = generate_opaque_token(24)
    snap.share_expires_at = utcnow() + timedelta(days=body.expires_in_days)
    log_activity(
        db,
        user_id=user.id,
        action="recap.shared",
        summary=f"Enabled expiring share link ({body.expires_in_days}d) for recap: {snap.title}",
        entity_type="recap",
        entity_id=str(snap.id),
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(snap)
    return serialize_recap(db, snap)


@router.delete("/{recap_id}/share", response_model=RecapResponse)
def revoke_recap_share(
    recap_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecapResponse:
    snap = _get_owned_recap(db, user, recap_id)
    snap.share_token = None
    snap.share_expires_at = None
    log_activity(
        db,
        user_id=user.id,
        action="recap.share_revoked",
        summary=f"Revoked share link for recap: {snap.title}",
        entity_type="recap",
        entity_id=str(snap.id),
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(snap)
    return serialize_recap(db, snap)


@router.delete("/{recap_id}", response_model=MessageResponse)
def delete_recap(
    recap_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    snap = _get_owned_recap(db, user, recap_id)
    title = snap.title
    db.delete(snap)
    log_activity(
        db,
        user_id=user.id,
        action="recap.deleted",
        summary=f"Deleted recap: {title}",
        entity_type="recap",
        entity_id=str(recap_id),
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Recap deleted.")
