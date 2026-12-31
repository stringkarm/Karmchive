from datetime import timedelta

from sqlalchemy.orm import Session

from app.core.security import ensure_utc, utcnow
from app.models.archive import Album
from app.models.backup import BackupJob
from app.models.collaboration import AlbumCollaborator, Notification
from app.models.memories import CalendarEvent
from app.models.personal import FutureLetter, Person
from app.models.user import User
from app.services.memory_service import get_user_today, safe_replace_year

CATEGORY_PREF_KEY: dict[str, str | None] = {
    "birthday": "birthdays",
    "anniversary": "anniversaries",
    "reminder": "reminders",
    "letter_unlock": "letter_unlocks",
    "backup": "backups",
    "storage_warning": "storage_warnings",
    "shared_invite": "shared_invites",
    "system": None,
}


def is_category_enabled(user: User, category: str) -> bool:
    pref_key = CATEGORY_PREF_KEY.get(category)
    if pref_key is None:
        return True
    prefs = (user.preferences.notification_preferences if user.preferences else None) or {}
    return bool(prefs.get(pref_key, True))


def create_notification_if_enabled(
    db: Session,
    user: User,
    *,
    category: str,
    title: str,
    message: str,
    action_url: str | None = None,
    dedupe_key: str | None = None,
) -> Notification | None:
    if not is_category_enabled(user, category):
        return None
    if dedupe_key:
        existing = (
            db.query(Notification)
            .filter(Notification.user_id == user.id, Notification.dedupe_key == dedupe_key)
            .first()
        )
        if existing:
            return existing
    notif = Notification(
        user_id=user.id,
        category=category,
        title=title[:200],
        message=message,
        action_url=action_url[:300] if action_url else None,
        dedupe_key=dedupe_key[:160] if dedupe_key else None,
        is_read=False,
    )
    db.add(notif)
    return notif


def sync_user_notifications(db: Session, user: User) -> None:
    """Idempotently generate gentle reminders from real archived data respecting user preferences."""
    today = get_user_today(user)
    changed = False

    # 1. Upcoming Calendar Events (birthdays/anniversaries within 7d; others within 3d)
    events = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()
    for ev in events:
        if ev.is_recurring_yearly:
            occ = safe_replace_year(ev.event_date, today.year)
            if occ < today:
                occ = safe_replace_year(ev.event_date, today.year + 1)
        else:
            occ = ev.event_date
        days_until = (occ - today).days
        if days_until < 0:
            continue

        if ev.event_type == "birthday" and days_until <= 7:
            when = "Today" if days_until == 0 else f"In {days_until} day{'s' if days_until != 1 else ''}"
            if create_notification_if_enabled(
                db,
                user,
                category="birthday",
                title=f"Birthday: {ev.title}",
                message=f"{when} ({occ.isoformat()}).",
                action_url="/calendar",
                dedupe_key=f"cal_bday:{ev.id}:{occ.isoformat()}",
            ) is not None:
                changed = True
        elif ev.event_type == "anniversary" and days_until <= 7:
            when = "Today" if days_until == 0 else f"In {days_until} day{'s' if days_until != 1 else ''}"
            if create_notification_if_enabled(
                db,
                user,
                category="anniversary",
                title=f"Anniversary: {ev.title}",
                message=f"{when} ({occ.isoformat()}).",
                action_url="/calendar",
                dedupe_key=f"cal_anniv:{ev.id}:{occ.isoformat()}",
            ) is not None:
                changed = True
        elif ev.event_type in ("reminder", "deadline", "milestone", "special_occasion", "travel") and days_until <= 3:
            when = "Today" if days_until == 0 else f"In {days_until} day{'s' if days_until != 1 else ''}"
            if create_notification_if_enabled(
                db,
                user,
                category="reminder",
                title=f"Upcoming: {ev.title}",
                message=f"{when} ({occ.isoformat()}).",
                action_url="/calendar",
                dedupe_key=f"cal_rem:{ev.id}:{occ.isoformat()}",
            ) is not None:
                changed = True

    # 2. Upcoming People birthdays (within 7 days)
    people = db.query(Person).filter(Person.user_id == user.id, Person.birthday.is_not(None)).all()
    for p in people:
        if not p.birthday:
            continue
        occ = safe_replace_year(p.birthday, today.year)
        if occ < today:
            occ = safe_replace_year(p.birthday, today.year + 1)
        days_until = (occ - today).days
        if 0 <= days_until <= 7:
            when = "Today" if days_until == 0 else f"In {days_until} day{'s' if days_until != 1 else ''}"
            if create_notification_if_enabled(
                db,
                user,
                category="birthday",
                title=f"{p.name}'s birthday",
                message=f"{when} ({occ.isoformat()}).",
                action_url="/people",
                dedupe_key=f"person_bday:{p.id}:{occ.isoformat()}",
            ) is not None:
                changed = True

    # 3. Unlocked & unopened Future Letters
    letters = (
        db.query(FutureLetter)
        .filter(
            FutureLetter.user_id == user.id,
            FutureLetter.unlock_date <= today,
            FutureLetter.opened_at.is_(None),
        )
        .all()
    )
    for letter in letters:
        if create_notification_if_enabled(
            db,
            user,
            category="letter_unlock",
            title=f"Letter unlocked: {letter.title}",
            message=f"Your letter written on {letter.written_date.isoformat()} is ready to open.",
            action_url="/letters",
            dedupe_key=f"letter_unlock:{letter.id}",
        ) is not None:
            changed = True

    # 4. Recent backup jobs (last 7 days)
    since = utcnow() - timedelta(days=7)
    jobs = (
        db.query(BackupJob)
        .filter(
            BackupJob.user_id == user.id,
            BackupJob.status.in_(("completed", "failed")),
        )
        .all()
    )
    for job in jobs:
        if job.completed_at and ensure_utc(job.completed_at) < since:
            continue
        if job.status == "completed":
            if create_notification_if_enabled(
                db,
                user,
                category="backup",
                title=f"Backup ready: {job.label}",
                message="Your ZIP export is ready to download from Backup & Export.",
                action_url="/backup",
                dedupe_key=f"backup_done:{job.id}",
            ) is not None:
                changed = True
        elif job.status == "failed":
            if create_notification_if_enabled(
                db,
                user,
                category="backup",
                title=f"Backup failed: {job.label}",
                message=job.error_message or "Please retry exporting from Backup & Export.",
                action_url="/backup",
                dedupe_key=f"backup_fail:{job.id}",
            ) is not None:
                changed = True

    # 5. Storage warnings (>= 80% / >= 95%)
    used = max(0, int(user.storage_used_bytes or 0))
    quota = max(1, int(user.storage_quota_bytes or 1))
    pct = (used / quota) * 100.0
    if pct >= 95:
        if create_notification_if_enabled(
            db,
            user,
            category="storage_warning",
            title="Storage almost full (95%+)",
            message=f"You are using {pct:.1f}% of your archive storage quota.",
            action_url="/backup",
            dedupe_key=f"storage_95:{today.strftime('%Y-%m')}",
        ) is not None:
            changed = True
    elif pct >= 80:
        if create_notification_if_enabled(
            db,
            user,
            category="storage_warning",
            title="Storage warning (80%+)",
            message=f"You are using {pct:.1f}% of your archive storage quota.",
            action_url="/backup",
            dedupe_key=f"storage_80:{today.strftime('%Y-%m')}",
        ) is not None:
            changed = True

    # 6. Pending shared album invitations matched by user_id or email
    pending_invites = (
        db.query(AlbumCollaborator)
        .filter(
            AlbumCollaborator.status == "pending",
            (AlbumCollaborator.invited_user_id == user.id)
            | (AlbumCollaborator.invited_email == user.email.lower()),
        )
        .all()
    )
    for inv in pending_invites:
        if inv.invited_user_id is None:
            inv.invited_user_id = user.id
            changed = True
        album = db.query(Album).filter(Album.id == inv.album_id, Album.deleted_at.is_(None)).first()
        if not album:
            continue
        if create_notification_if_enabled(
            db,
            user,
            category="shared_invite",
            title=f"Album invitation: {album.title}",
            message=f"You were invited as a {inv.role}. Respond under Albums → Shared with Me.",
            action_url="/albums?tab=shared",
            dedupe_key=f"album_invite:{inv.id}",
        ) is not None:
            changed = True

    if changed:
        db.commit()
