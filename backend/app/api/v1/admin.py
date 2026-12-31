from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import require_admin
from app.core.database import get_db
from app.core.security import utcnow
from app.models.user import User, UserSession

router = APIRouter(prefix="/admin", tags=["Administration"])


@router.get("/overview")
def admin_overview(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    """Aggregate platform statistics only. Never exposes private user content or vault data."""
    now = utcnow()
    total_users = db.query(func.count(User.id)).scalar() or 0
    active_users = db.query(func.count(User.id)).filter(User.is_active.is_(True)).scalar() or 0
    active_sessions = (
        db.query(func.count(UserSession.id))
        .filter(UserSession.revoked_at.is_(None), UserSession.expires_at > now)
        .scalar()
        or 0
    )
    total_storage_used = db.query(func.coalesce(func.sum(User.storage_used_bytes), 0)).scalar() or 0

    return {
        "total_users": int(total_users),
        "active_users": int(active_users),
        "active_sessions": int(active_sessions),
        "total_storage_used_bytes": int(total_storage_used),
    }
