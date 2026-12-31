import hashlib
import io
import json
import re
import tempfile
import time
import uuid
import zipfile
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.security import decrypt_bytes, ensure_utc, sign_resource_access, utcnow
from app.core.storage import get_storage_provider
from app.models.archive import Album, AlbumMedia, MediaItem
from app.models.backup import BackupJob
from app.models.memories import EVENT_TYPES, CalendarEvent, JournalEntry, JournalMedia
from app.models.personal import DocumentItem, FutureLetter, Person, PersonAlbum, PersonMedia, PlaceMedia, SavedPlace
from app.models.user import User
from app.models.vault import VaultConfig, VaultItem
from app.schemas.backup import (
    BackupInspectResponse,
    BackupJobResponse,
    BackupOverviewResponse,
    BackupRestoreResponse,
    StorageCategoryBreakdown,
)
from app.services.memory_service import get_user_today, sanitize_journal_html
from app.services.user_service import log_activity

MAX_INSPECT_UNCOMPRESSED_BYTES = 500 * 1024 * 1024  # 500 MiB safety guard
BACKUP_EXPORT_TTL_DAYS = 7

RESTORE_INSTRUCTIONS = """KARMCHIVE — Backup & Restoration Guide
=======================================

Official Tagline: "Your life, your stories, your memories — kept forever."

Contents of this archive (depending on export options selected):
- manifest.json                  Format version, export timestamp, and item counts
- metadata/archive_metadata.json Albums, places, people, letters, media & document index
- journals/journals.json         Structured journal entries (restorable in KARMCHIVE)
- journals/entries/*.md          Human-readable Markdown copies of your journal entries
- calendar/events.ics            Standard RFC 5545 calendar (importable in Google/Apple Calendar)
- calendar/events.json           Structured calendar events (restorable in KARMCHIVE)
- media/originals/*              Untouched original photos and videos
- documents/files/*              Your authorized document files (decrypted for owner export)
- vault/vault_encrypted_backup.json  Optional zero-knowledge encrypted Private Vault backup
                                     (contains AES-256-GCM ciphertext and KDF metadata ONLY;
                                      requires your Master Passphrase or Recovery Key to decrypt)

Privacy & Security Notice:
- Password hashes, TOTP 2FA secrets, recovery code hashes, and active session tokens
  are NEVER included in any KARMCHIVE export.
- Future letters whose unlock date has not arrived yet remain sealed and redacted.
- Private Vault contents are excluded by default unless explicitly opted in.

How to restore inside KARMCHIVE:
1. Sign in to KARMCHIVE on any device.
2. Open Backup & Export (/backup).
3. In "Verify & Restore", select this ZIP archive and click "Inspect & Verify Backup".
4. Click "Restore Records (Non-Destructive)" to import journals, calendar events,
   saved places, and people without duplicating existing records.
5. Re-upload original photos/videos from media/originals/ and documents from documents/files/
   using the Photos & Videos and Documents pages (if rebuilding from scratch).
"""


def _safe_zip_name(name: str, fallback: str = "item") -> str:
    """Sanitize a filename or label for safe inclusion inside a ZIP archive path."""
    cleaned = str(name or "").replace("\\", "/").split("/")[-1]
    cleaned = re.sub(r"[\x00-\x1f\x7f<>:\"|?*]+", "_", cleaned)
    cleaned = cleaned.replace("..", "_").strip(" .")
    if not cleaned:
        cleaned = fallback
    if len(cleaned) > 120:
        stem = Path(cleaned).stem[:90]
        suffix = Path(cleaned).suffix[:20]
        cleaned = f"{stem}{suffix}" or fallback
    return cleaned


def _dedupe_zip_path(preferred: str, used: set[str]) -> str:
    if preferred not in used:
        used.add(preferred)
        return preferred
    p = Path(preferred)
    stem = p.stem
    suffix = p.suffix
    parent = p.parent.as_posix()
    counter = 2
    while True:
        candidate = f"{parent}/{stem}_{counter}{suffix}" if parent and parent != "." else f"{stem}_{counter}{suffix}"
        if candidate not in used:
            used.add(candidate)
            return candidate
        counter += 1


def _ics_escape(value: str | None) -> str:
    if not value:
        return ""
    return (
        str(value)
        .replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def build_ics_calendar(events: list[CalendarEvent], tz_name: str = "Asia/Manila") -> str:
    """Generate a standards-compliant RFC 5545 iCalendar string for calendar events."""
    stamp = utcnow().strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//KARMCHIVE//Memory Calendar//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:KARMCHIVE Memories ({tz_name})",
    ]
    for ev in events:
        lines.append("BEGIN:VEVENT")
        lines.append(f"UID:{ev.id}@karmchive")
        lines.append(f"DTSTAMP:{stamp}")
        lines.append(f"DTSTART;VALUE=DATE:{ev.event_date.strftime('%Y%m%d')}")
        if ev.end_date and ev.end_date >= ev.event_date:
            exclusive_end = ev.end_date + timedelta(days=1)
            lines.append(f"DTEND;VALUE=DATE:{exclusive_end.strftime('%Y%m%d')}")
        if ev.is_recurring_yearly:
            lines.append("RRULE:FREQ=YEARLY")
        lines.append(f"SUMMARY:{_ics_escape(ev.title)}")
        if ev.description:
            lines.append(f"DESCRIPTION:{_ics_escape(ev.description)}")
        if ev.location_label:
            lines.append(f"LOCATION:{_ics_escape(ev.location_label)}")
        lines.append(f"CATEGORIES:{_ics_escape(ev.event_type)}")
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


def _signed_backup_download_url(job: BackupJob) -> str | None:
    if job.status != "completed" or not job.storage_key:
        return None
    if job.expires_at and ensure_utc(job.expires_at) <= utcnow():
        return None
    exp = int(time.time()) + get_settings().SIGNED_MEDIA_URL_TTL_SECONDS
    sig = sign_resource_access("backup", job.id, job.user_id, "download", exp)
    return f"/api/v1/backups/{job.id}/download?uid={job.user_id}&exp={exp}&sig={sig}"


def serialize_backup_job(job: BackupJob) -> BackupJobResponse:
    return BackupJobResponse(
        id=job.id,
        export_type=job.export_type,  # type: ignore[arg-type]
        status=job.status,  # type: ignore[arg-type]
        label=job.label,
        options=dict(job.options_json or {}),
        filename=job.filename,
        mime_type=job.mime_type,
        file_size_bytes=max(0, int(job.file_size_bytes or 0)),
        item_counts=dict(job.item_counts_json or {}),
        sha256_checksum=job.sha256_checksum,
        error_message=job.error_message,
        download_url=_signed_backup_download_url(job),
        created_at=ensure_utc(job.created_at),
        started_at=ensure_utc(job.started_at) if job.started_at else None,
        completed_at=ensure_utc(job.completed_at) if job.completed_at else None,
        expires_at=ensure_utc(job.expires_at) if job.expires_at else None,
    )


def compute_storage_overview(db: Session, user: User) -> BackupOverviewResponse:
    settings = get_settings()
    media_rows = db.query(MediaItem).filter(MediaItem.user_id == user.id).all()
    doc_rows = db.query(DocumentItem).filter(DocumentItem.user_id == user.id).all()
    people_rows = db.query(Person).filter(Person.user_id == user.id).all()
    backup_rows = db.query(BackupJob).filter(BackupJob.user_id == user.id).all()

    photos_bytes = 0
    videos_bytes = 0
    thumbnails_bytes = 0
    trash_bytes = 0
    active_photos = 0
    active_videos = 0
    trash_count = 0

    for m in media_rows:
        orig = max(0, int(m.file_size_bytes or 0))
        thumb = max(0, int(m.thumbnail_size_bytes or 0))
        if m.deleted_at is not None:
            trash_bytes += orig + thumb
            trash_count += 1
        else:
            if m.media_type == "photo":
                photos_bytes += orig
                active_photos += 1
            else:
                videos_bytes += orig
                active_videos += 1
            thumbnails_bytes += thumb

    documents_bytes = 0
    active_docs = 0
    for d in doc_rows:
        sz = max(0, int(d.file_size_bytes or 0))
        if d.deleted_at is not None:
            trash_bytes += sz
            trash_count += 1
        else:
            documents_bytes += sz
            active_docs += 1

    avatars_bytes = max(0, int(user.profile.avatar_size_bytes or 0)) if user.profile else 0
    for p in people_rows:
        avatars_bytes += max(0, int(p.avatar_size_bytes or 0))

    now = utcnow()
    exports_bytes = 0
    active_exports = 0
    last_completed_at = None
    for b in backup_rows:
        if b.status == "completed":
            if b.completed_at and (last_completed_at is None or ensure_utc(b.completed_at) > last_completed_at):
                last_completed_at = ensure_utc(b.completed_at)
            if not b.expires_at or ensure_utc(b.expires_at) > now:
                exports_bytes += max(0, int(b.file_size_bytes or 0))
                active_exports += 1

    albums_count = db.query(Album).filter(Album.user_id == user.id, Album.deleted_at.is_(None)).count()
    trash_albums = db.query(Album).filter(Album.user_id == user.id, Album.deleted_at.is_not(None)).count()
    journals_count = db.query(JournalEntry).filter(JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_(None)).count()
    trash_journals = db.query(JournalEntry).filter(JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_not(None)).count()
    events_count = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).count()
    places_count = db.query(SavedPlace).filter(SavedPlace.user_id == user.id).count()
    letters_count = db.query(FutureLetter).filter(FutureLetter.user_id == user.id).count()

    trash_count += trash_albums + trash_journals

    used_bytes = photos_bytes + videos_bytes + thumbnails_bytes + documents_bytes + avatars_bytes + trash_bytes
    quota_bytes = max(1, int(user.storage_quota_bytes or settings.DEFAULT_STORAGE_QUOTA_BYTES))
    used_percentage = round(min(100.0, (used_bytes / quota_bytes) * 100.0), 2)

    s3_configured = bool(
        settings.STORAGE_PROVIDER == "s3"
        and settings.S3_ACCESS_KEY
        and settings.S3_SECRET_KEY
        and settings.S3_BUCKET_ORIGINALS
    )

    return BackupOverviewResponse(
        storage=StorageCategoryBreakdown(
            photos_bytes=photos_bytes,
            videos_bytes=videos_bytes,
            thumbnails_bytes=thumbnails_bytes,
            documents_bytes=documents_bytes,
            avatars_bytes=avatars_bytes,
            trash_bytes=trash_bytes,
            exports_bytes=exports_bytes,
            used_bytes=used_bytes,
            quota_bytes=quota_bytes,
            used_percentage=used_percentage,
        ),
        counts={
            "photos": active_photos,
            "videos": active_videos,
            "albums": albums_count,
            "journals": journals_count,
            "events": events_count,
            "places": places_count,
            "people": len(people_rows),
            "letters": letters_count,
            "documents": active_docs,
            "trash": trash_count,
        },
        storage_provider=settings.STORAGE_PROVIDER,
        s3_configured=s3_configured,
        last_completed_backup_at=last_completed_at,
        active_exports_count=active_exports,
        trash_retention_days=settings.TRASH_RETENTION_DAYS,
    )


def reconcile_user_storage(db: Session, user: User) -> int:
    """Recompute user.storage_used_bytes strictly from persisted media, documents, and avatars."""
    media_total = 0
    for m in db.query(MediaItem).filter(MediaItem.user_id == user.id).all():
        media_total += max(0, int(m.file_size_bytes or 0)) + max(0, int(m.thumbnail_size_bytes or 0))

    doc_total = 0
    for d in db.query(DocumentItem).filter(DocumentItem.user_id == user.id).all():
        doc_total += max(0, int(d.file_size_bytes or 0))

    avatar_total = max(0, int(user.profile.avatar_size_bytes or 0)) if user.profile else 0
    for p in db.query(Person).filter(Person.user_id == user.id).all():
        avatar_total += max(0, int(p.avatar_size_bytes or 0))

    new_total = media_total + doc_total + avatar_total
    user.storage_used_bytes = new_total
    db.commit()
    db.refresh(user)
    return new_total


def _serialize_journal_for_export(entry: JournalEntry, media_ids: list[str]) -> dict[str, Any]:
    return {
        "id": str(entry.id),
        "title": entry.title,
        "content_html": entry.content_html or "",
        "content_text": entry.content_text or "",
        "entry_date": entry.entry_date.isoformat(),
        "mood": entry.mood,
        "prompt_used": entry.prompt_used,
        "tags": list(entry.tags or []),
        "location_label": entry.location_label,
        "is_private": bool(entry.is_private),
        "is_favorite": bool(entry.is_favorite),
        "is_draft": bool(entry.is_draft),
        "deleted_at": ensure_utc(entry.deleted_at).isoformat() if entry.deleted_at else None,
        "media_ids": media_ids,
        "created_at": ensure_utc(entry.created_at).isoformat(),
        "updated_at": ensure_utc(entry.updated_at).isoformat(),
    }


def _journal_to_markdown(entry: JournalEntry) -> str:
    lines = [
        "---",
        f'title: "{entry.title.replace(chr(34), chr(39))}"',
        f"date: {entry.entry_date.isoformat()}",
    ]
    if entry.mood:
        lines.append(f"mood: {entry.mood}")
    if entry.location_label:
        lines.append(f'location: "{entry.location_label.replace(chr(34), chr(39))}"')
    if entry.tags:
        lines.append(f"tags: [{', '.join(entry.tags)}]")
    lines.append(f"private: {str(bool(entry.is_private)).lower()}")
    lines.append(f"draft: {str(bool(entry.is_draft)).lower()}")
    lines.append("---")
    lines.append("")
    lines.append(f"# {entry.title}")
    lines.append("")
    if entry.prompt_used:
        lines.append(f"> Prompt: {entry.prompt_used}")
        lines.append("")
    lines.append(entry.content_text or "")
    lines.append("")
    return "\n".join(lines)


def _serialize_event_for_export(ev: CalendarEvent) -> dict[str, Any]:
    return {
        "id": str(ev.id),
        "title": ev.title,
        "description": ev.description,
        "event_type": ev.event_type,
        "event_date": ev.event_date.isoformat(),
        "end_date": ev.end_date.isoformat() if ev.end_date else None,
        "event_time": ev.event_time,
        "is_all_day": bool(ev.is_all_day),
        "is_recurring_yearly": bool(ev.is_recurring_yearly),
        "location_label": ev.location_label,
        "tags": list(ev.tags or []),
        "color": ev.color,
        "is_favorite": bool(ev.is_favorite),
        "created_at": ensure_utc(ev.created_at).isoformat(),
    }


def _write_json(zf: zipfile.ZipFile, path: str, data: Any) -> None:
    zf.writestr(path, json.dumps(data, indent=2, ensure_ascii=False).encode("utf-8"))


def execute_backup_job(job_id: uuid.UUID, session_factory: sessionmaker) -> None:
    """Background worker that generates a ZIP backup, uploads it to object storage, and records SHA-256."""
    db: Session = session_factory()
    storage = get_storage_provider()
    try:
        job = db.query(BackupJob).filter(BackupJob.id == job_id).first()
        if not job:
            return
        user = db.query(User).filter(User.id == job.user_id).first()
        if not user:
            job.status = "failed"
            job.error_message = "Owner account no longer exists."
            job.completed_at = utcnow()
            db.commit()
            return

        job.status = "processing"
        job.started_at = utcnow()
        db.commit()

        opts = dict(job.options_json or {})
        include_media = bool(opts.get("include_media", True))
        include_documents = bool(opts.get("include_documents", True))
        include_vault_ciphertext = bool(opts.get("include_vault_ciphertext", False))
        include_trash = bool(opts.get("include_trash", False))
        album_id_str = opts.get("album_id")

        tz_name = (user.preferences.timezone if user.preferences else None) or "Asia/Manila"
        today = get_user_today(user)
        exported_at_iso = utcnow().isoformat()
        owner_name = (
            user.profile.display_name
            if user.profile and user.profile.display_name
            else user.email.split("@")[0]
        )

        counts: dict[str, int] = {}
        used_paths: set[str] = set()
        warnings: list[str] = []

        def _write_media_original(zf: zipfile.ZipFile, item: MediaItem, folder: str = "media/originals") -> str | None:
            try:
                raw_bytes, _ = storage.get_object("originals", item.storage_key)
            except Exception:
                warnings.append(f"Missing original file in storage for media {item.id} ({item.original_filename}).")
                return None
            safe_name = _safe_zip_name(item.original_filename, f"{item.id}.bin")
            entry_path = _dedupe_zip_path(f"{folder}/{safe_name}", used_paths)
            zf.writestr(entry_path, raw_bytes)
            return entry_path

        def _write_document_file(zf: zipfile.ZipFile, doc: DocumentItem, folder: str = "documents/files") -> str | None:
            try:
                stored_bytes, _ = storage.get_object("originals", doc.storage_key)
                plain_bytes = decrypt_bytes(stored_bytes) if doc.is_encrypted else stored_bytes
            except Exception:
                warnings.append(f"Unable to read/decrypt document {doc.id} ({doc.original_filename}).")
                return None
            cat_folder = _safe_zip_name(doc.category or "Personal", "Personal")
            safe_name = _safe_zip_name(doc.original_filename, f"{doc.id}.bin")
            entry_path = _dedupe_zip_path(f"{folder}/{cat_folder}/{safe_name}", used_paths)
            zf.writestr(entry_path, plain_bytes)
            return entry_path

        with tempfile.SpooledTemporaryFile(max_size=16 * 1024 * 1024) as tmp:
            with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                export_type = job.export_type

                if export_type == "album":
                    if not album_id_str:
                        raise ValueError("Missing album_id for album export.")
                    album = (
                        db.query(Album)
                        .filter(Album.id == uuid.UUID(str(album_id_str)), Album.user_id == user.id)
                        .first()
                    )
                    if not album:
                        raise ValueError("Album not found.")
                    links = (
                        db.query(AlbumMedia, MediaItem)
                        .join(MediaItem, AlbumMedia.media_id == MediaItem.id)
                        .filter(AlbumMedia.album_id == album.id, MediaItem.user_id == user.id)
                        .order_by(AlbumMedia.position.asc())
                        .all()
                    )
                    media_meta = []
                    files_written = 0
                    for link, item in links:
                        if item.deleted_at is not None and not include_trash:
                            continue
                        zpath = _write_media_original(zf, item, "media/originals") if include_media else None
                        if zpath:
                            files_written += 1
                        media_meta.append(
                            {
                                "id": str(item.id),
                                "position": link.position,
                                "media_type": item.media_type,
                                "original_filename": item.original_filename,
                                "caption": item.caption,
                                "description": item.description,
                                "tags": list(item.tags or []),
                                "taken_at": ensure_utc(item.taken_at).isoformat() if item.taken_at else None,
                                "location_label": item.location_label,
                                "zip_path": zpath,
                            }
                        )
                    _write_json(
                        zf,
                        "album.json",
                        {
                            "id": str(album.id),
                            "title": album.title,
                            "description": album.description,
                            "category": album.category,
                            "event_date": album.event_date.isoformat() if album.event_date else None,
                            "location_label": album.location_label,
                            "tags": list(album.tags or []),
                            "is_favorite": bool(album.is_favorite),
                            "media": media_meta,
                        },
                    )
                    counts = {"albums": 1, "media_items": len(media_meta), "media_files": files_written}

                elif export_type == "journals":
                    q = db.query(JournalEntry).filter(JournalEntry.user_id == user.id)
                    if not include_trash:
                        q = q.filter(JournalEntry.deleted_at.is_(None))
                    entries = q.order_by(JournalEntry.entry_date.asc()).all()
                    journal_data = []
                    media_written_ids: set[uuid.UUID] = set()
                    for entry in entries:
                        links = (
                            db.query(MediaItem)
                            .join(JournalMedia, JournalMedia.media_id == MediaItem.id)
                            .filter(JournalMedia.journal_id == entry.id, MediaItem.user_id == user.id)
                            .order_by(JournalMedia.position.asc())
                            .all()
                        )
                        linked_ids = [str(m.id) for m in links if (include_trash or m.deleted_at is None)]
                        journal_data.append(_serialize_journal_for_export(entry, linked_ids))
                        md_name = _safe_zip_name(f"{entry.entry_date.isoformat()}_{entry.title}.md", f"{entry.id}.md")
                        md_path = _dedupe_zip_path(f"journals/entries/{md_name}", used_paths)
                        zf.writestr(md_path, _journal_to_markdown(entry).encode("utf-8"))
                        if include_media:
                            for m in links:
                                if m.id in media_written_ids or (m.deleted_at is not None and not include_trash):
                                    continue
                                if _write_media_original(zf, m, "journals/media"):
                                    media_written_ids.add(m.id)
                    _write_json(zf, "journals/journals.json", journal_data)
                    counts = {"journals": len(journal_data), "media_files": len(media_written_ids)}

                elif export_type == "calendar":
                    events = (
                        db.query(CalendarEvent)
                        .filter(CalendarEvent.user_id == user.id)
                        .order_by(CalendarEvent.event_date.asc())
                        .all()
                    )
                    _write_json(zf, "calendar/events.json", [_serialize_event_for_export(e) for e in events])
                    zf.writestr("calendar/events.ics", build_ics_calendar(events, tz_name).encode("utf-8"))
                    counts = {"events": len(events)}

                elif export_type == "documents":
                    q = db.query(DocumentItem).filter(DocumentItem.user_id == user.id)
                    if not include_trash:
                        q = q.filter(DocumentItem.deleted_at.is_(None))
                    docs = q.order_by(DocumentItem.created_at.asc()).all()
                    docs_meta = []
                    doc_files = 0
                    for doc in docs:
                        zpath = _write_document_file(zf, doc, "documents/files")
                        if zpath:
                            doc_files += 1
                        docs_meta.append(
                            {
                                "id": str(doc.id),
                                "title": doc.title,
                                "original_filename": doc.original_filename,
                                "mime_type": doc.mime_type,
                                "category": doc.category,
                                "description": doc.description,
                                "tags": list(doc.tags or []),
                                "file_size_bytes": int(doc.file_size_bytes),
                                "is_sensitive": bool(doc.is_sensitive),
                                "is_favorite": bool(doc.is_favorite),
                                "deleted_at": ensure_utc(doc.deleted_at).isoformat() if doc.deleted_at else None,
                                "zip_path": zpath,
                            }
                        )
                    _write_json(zf, "documents/documents.json", docs_meta)
                    counts = {"documents": len(docs_meta), "document_files": doc_files}

                else:
                    # "full_archive" or "metadata"
                    want_media_files = export_type == "full_archive" and include_media
                    want_doc_files = export_type == "full_archive" and include_documents

                    media_q = db.query(MediaItem).filter(MediaItem.user_id == user.id)
                    album_q = db.query(Album).filter(Album.user_id == user.id)
                    journal_q = db.query(JournalEntry).filter(JournalEntry.user_id == user.id)
                    doc_q = db.query(DocumentItem).filter(DocumentItem.user_id == user.id)
                    if not include_trash:
                        media_q = media_q.filter(MediaItem.deleted_at.is_(None))
                        album_q = album_q.filter(Album.deleted_at.is_(None))
                        journal_q = journal_q.filter(JournalEntry.deleted_at.is_(None))
                        doc_q = doc_q.filter(DocumentItem.deleted_at.is_(None))

                    media_items = media_q.order_by(MediaItem.created_at.asc()).all()
                    albums = album_q.order_by(Album.created_at.asc()).all()
                    journals = journal_q.order_by(JournalEntry.entry_date.asc()).all()
                    events = db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).order_by(CalendarEvent.event_date.asc()).all()
                    places = db.query(SavedPlace).filter(SavedPlace.user_id == user.id).order_by(SavedPlace.created_at.asc()).all()
                    people = db.query(Person).filter(Person.user_id == user.id).order_by(Person.name.asc()).all()
                    letters = db.query(FutureLetter).filter(FutureLetter.user_id == user.id).order_by(FutureLetter.unlock_date.asc()).all()
                    docs = doc_q.order_by(DocumentItem.created_at.asc()).all()

                    media_meta = []
                    media_files_written = 0
                    for m in media_items:
                        zpath = _write_media_original(zf, m, "media/originals") if want_media_files else None
                        if zpath:
                            media_files_written += 1
                        media_meta.append(
                            {
                                "id": str(m.id),
                                "media_type": m.media_type,
                                "original_filename": m.original_filename,
                                "mime_type": m.mime_type,
                                "file_size_bytes": int(m.file_size_bytes),
                                "width": m.width,
                                "height": m.height,
                                "duration_seconds": m.duration_seconds,
                                "caption": m.caption,
                                "description": m.description,
                                "tags": list(m.tags or []),
                                "taken_at": ensure_utc(m.taken_at).isoformat() if m.taken_at else None,
                                "location_label": m.location_label,
                                "is_favorite": bool(m.is_favorite),
                                "deleted_at": ensure_utc(m.deleted_at).isoformat() if m.deleted_at else None,
                                "zip_path": zpath,
                            }
                        )

                    album_meta = []
                    for a in albums:
                        m_links = (
                            db.query(AlbumMedia.media_id)
                            .filter(AlbumMedia.album_id == a.id)
                            .order_by(AlbumMedia.position.asc())
                            .all()
                        )
                        album_meta.append(
                            {
                                "id": str(a.id),
                                "title": a.title,
                                "description": a.description,
                                "category": a.category,
                                "event_date": a.event_date.isoformat() if a.event_date else None,
                                "location_label": a.location_label,
                                "tags": list(a.tags or []),
                                "is_favorite": bool(a.is_favorite),
                                "deleted_at": ensure_utc(a.deleted_at).isoformat() if a.deleted_at else None,
                                "media_ids": [str(mid) for (mid,) in m_links],
                            }
                        )

                    journal_data = []
                    for entry in journals:
                        j_links = (
                            db.query(JournalMedia.media_id)
                            .filter(JournalMedia.journal_id == entry.id)
                            .order_by(JournalMedia.position.asc())
                            .all()
                        )
                        journal_data.append(_serialize_journal_for_export(entry, [str(mid) for (mid,) in j_links]))
                        md_name = _safe_zip_name(f"{entry.entry_date.isoformat()}_{entry.title}.md", f"{entry.id}.md")
                        md_path = _dedupe_zip_path(f"journals/entries/{md_name}", used_paths)
                        zf.writestr(md_path, _journal_to_markdown(entry).encode("utf-8"))
                    _write_json(zf, "journals/journals.json", journal_data)

                    events_data = [_serialize_event_for_export(e) for e in events]
                    _write_json(zf, "calendar/events.json", events_data)
                    zf.writestr("calendar/events.ics", build_ics_calendar(events, tz_name).encode("utf-8"))

                    places_data = []
                    for p in places:
                        pm_links = db.query(PlaceMedia.media_id).filter(PlaceMedia.place_id == p.id).all()
                        places_data.append(
                            {
                                "id": str(p.id),
                                "name": p.name,
                                "description": p.description,
                                "address_label": p.address_label,
                                "latitude": p.latitude,
                                "longitude": p.longitude,
                                "has_visited": bool(p.has_visited),
                                "visited_date": p.visited_date.isoformat() if p.visited_date else None,
                                "travel_notes": p.travel_notes,
                                "travel_collection": p.travel_collection,
                                "tags": list(p.tags or []),
                                "is_favorite": bool(p.is_favorite),
                                "media_ids": [str(mid) for (mid,) in pm_links],
                            }
                        )

                    people_data = []
                    for person in people:
                        pm_links = db.query(PersonMedia.media_id).filter(PersonMedia.person_id == person.id).all()
                        pa_links = db.query(PersonAlbum.album_id).filter(PersonAlbum.person_id == person.id).all()
                        people_data.append(
                            {
                                "id": str(person.id),
                                "name": person.name,
                                "relationship_label": person.relationship_label,
                                "birthday": person.birthday.isoformat() if person.birthday else None,
                                "important_dates": list(person.important_dates or []),
                                "notes": person.notes,
                                "tags": list(person.tags or []),
                                "is_favorite": bool(person.is_favorite),
                                "media_ids": [str(mid) for (mid,) in pm_links],
                                "album_ids": [str(aid) for (aid,) in pa_links],
                            }
                        )

                    # Respect server-enforced Future Letter unlock lock: redact still-locked letters!
                    letters_data = []
                    for letter in letters:
                        is_unlocked = letter.unlock_date <= today
                        letters_data.append(
                            {
                                "id": str(letter.id),
                                "title": letter.title,
                                "written_date": letter.written_date.isoformat(),
                                "unlock_date": letter.unlock_date.isoformat(),
                                "is_locked": not is_unlocked,
                                "body_redacted": not is_unlocked,
                                "body_html": letter.body_html if is_unlocked else None,
                                "body_text": letter.body_text if is_unlocked else None,
                                "tags": list(letter.tags or []),
                                "is_favorite": bool(letter.is_favorite),
                            }
                        )

                    docs_meta = []
                    doc_files_written = 0
                    for doc in docs:
                        zpath = _write_document_file(zf, doc, "documents/files") if want_doc_files else None
                        if zpath:
                            doc_files_written += 1
                        docs_meta.append(
                            {
                                "id": str(doc.id),
                                "title": doc.title,
                                "original_filename": doc.original_filename,
                                "mime_type": doc.mime_type,
                                "category": doc.category,
                                "description": doc.description,
                                "tags": list(doc.tags or []),
                                "file_size_bytes": int(doc.file_size_bytes),
                                "is_sensitive": bool(doc.is_sensitive),
                                "is_favorite": bool(doc.is_favorite),
                                "deleted_at": ensure_utc(doc.deleted_at).isoformat() if doc.deleted_at else None,
                                "zip_path": zpath,
                            }
                        )
                    if docs_meta:
                        _write_json(zf, "documents/documents.json", docs_meta)

                    # Strictly safe profile metadata (NEVER password_hash, TOTP secrets, recovery codes, or sessions)
                    archive_metadata = {
                        "profile": {
                            "display_name": owner_name,
                            "bio": user.profile.bio if user.profile else None,
                            "birthday": user.profile.birthday.isoformat() if (user.profile and user.profile.birthday) else None,
                            "location_label": user.profile.location_label if user.profile else None,
                            "timezone": tz_name,
                        },
                        "media": media_meta,
                        "albums": album_meta,
                        "places": places_data,
                        "people": people_data,
                        "letters": letters_data,
                        "documents": docs_meta,
                    }
                    _write_json(zf, "metadata/archive_metadata.json", archive_metadata)

                    vault_items_count = 0
                    if include_vault_ciphertext:
                        vcfg = db.query(VaultConfig).filter(VaultConfig.user_id == user.id).first()
                        vitems = db.query(VaultItem).filter(VaultItem.user_id == user.id).all()
                        if vcfg or vitems:
                            vault_backup = {
                                "notice": "Zero-knowledge encrypted backup. Ciphertext only — requires your Master Passphrase or Recovery Key.",
                                "config": {
                                    "kdf_algorithm": vcfg.kdf_algorithm,
                                    "kdf_iterations": vcfg.kdf_iterations,
                                    "kdf_salt_b64": vcfg.kdf_salt_b64,
                                    "wrapped_key_passphrase_b64": vcfg.wrapped_key_passphrase_b64,
                                    "wrapped_key_passphrase_iv_b64": vcfg.wrapped_key_passphrase_iv_b64,
                                    "recovery_salt_b64": vcfg.recovery_salt_b64,
                                    "wrapped_key_recovery_b64": vcfg.wrapped_key_recovery_b64,
                                    "wrapped_key_recovery_iv_b64": vcfg.wrapped_key_recovery_iv_b64,
                                    "key_verifier_ciphertext_b64": vcfg.key_verifier_ciphertext_b64,
                                    "key_verifier_iv_b64": vcfg.key_verifier_iv_b64,
                                    "auto_lock_minutes": vcfg.auto_lock_minutes,
                                    "crypto_version": vcfg.crypto_version,
                                }
                                if vcfg
                                else None,
                                "items": [
                                    {
                                        "id": str(vi.id),
                                        "category": vi.category,
                                        "ciphertext_b64": vi.ciphertext_b64,
                                        "iv_b64": vi.iv_b64,
                                        "crypto_version": vi.crypto_version,
                                        "is_favorite": bool(vi.is_favorite),
                                    }
                                    for vi in vitems
                                ],
                            }
                            _write_json(zf, "vault/vault_encrypted_backup.json", vault_backup)
                            vault_items_count = len(vitems)

                    counts = {
                        "media_items": len(media_items),
                        "media_files": media_files_written,
                        "albums": len(albums),
                        "journals": len(journals),
                        "events": len(events),
                        "places": len(places),
                        "people": len(people),
                        "letters": len(letters),
                        "documents": len(docs),
                        "document_files": doc_files_written,
                        "vault_encrypted_items": vault_items_count,
                    }

                manifest = {
                    "app": "KARMCHIVE",
                    "tagline": "Your life, your stories, your memories — kept forever.",
                    "format_version": "1.0",
                    "export_type": export_type,
                    "exported_at": exported_at_iso,
                    "owner_display_name": owner_name,
                    "timezone": tz_name,
                    "options": opts,
                    "item_counts": counts,
                    "warnings": warnings,
                }
                _write_json(zf, "manifest.json", manifest)
                zf.writestr("RESTORE_INSTRUCTIONS.txt", RESTORE_INSTRUCTIONS.encode("utf-8"))

            tmp.seek(0)
            archive_bytes = tmp.read()

        checksum = hashlib.sha256(archive_bytes).hexdigest()
        slug = _safe_zip_name(job.export_type, "export")
        date_stamp = utcnow().strftime("%Y%m%d_%H%M%S")
        filename = f"karmchive_{slug}_{date_stamp}.zip"
        storage_key = f"users/{user.id}/exports/{job.id}/{filename}"

        storage.put_object("originals", storage_key, archive_bytes, "application/zip")

        job.status = "completed"
        job.storage_key = storage_key
        job.filename = filename
        job.mime_type = "application/zip"
        job.file_size_bytes = len(archive_bytes)
        job.sha256_checksum = checksum
        job.item_counts_json = counts
        job.completed_at = utcnow()
        job.expires_at = utcnow() + timedelta(days=BACKUP_EXPORT_TTL_DAYS)

        log_activity(
            db,
            user_id=user.id,
            action="backup.completed",
            entity_type="backup",
            entity_id=str(job.id),
            summary=f"Completed {job.export_type} backup export ({len(archive_bytes)} bytes)",
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        try:
            failed_job = db.query(BackupJob).filter(BackupJob.id == job_id).first()
            if failed_job:
                failed_job.status = "failed"
                failed_job.error_message = str(exc)[:500]
                failed_job.completed_at = utcnow()
                db.commit()
        except Exception:
            db.rollback()
    finally:
        db.close()


def _safe_load_zip_json(zf: zipfile.ZipFile, path: str) -> Any | None:
    try:
        info = zf.getinfo(path)
    except KeyError:
        return None
    if info.file_size > 50 * 1024 * 1024:
        raise ValueError(f"ZIP entry {path} exceeds allowed JSON size.")
    raw = zf.read(path)
    return json.loads(raw.decode("utf-8"))


def _validate_zip_archive(raw_bytes: bytes) -> tuple[zipfile.ZipFile, str, list[str], int]:
    checksum = hashlib.sha256(raw_bytes).hexdigest()
    warnings: list[str] = []
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_bytes), "r")
    except (zipfile.BadZipFile, OSError) as exc:
        raise ValueError("Uploaded file is not a valid ZIP archive.") from exc

    total_uncompressed = 0
    for info in zf.infolist():
        name = info.filename.replace("\\", "/")
        if name.startswith("/") or ".." in name.split("/"):
            zf.close()
            raise ValueError("ZIP archive contains unsafe file paths.")
        total_uncompressed += max(0, info.file_size)
        if total_uncompressed > MAX_INSPECT_UNCOMPRESSED_BYTES:
            zf.close()
            raise ValueError("ZIP archive uncompressed size exceeds the 500 MB inspection limit.")

    return zf, checksum, warnings, total_uncompressed


def inspect_backup_zip(raw_bytes: bytes) -> BackupInspectResponse:
    zf, checksum, warnings, total_uncompressed = _validate_zip_archive(raw_bytes)
    try:
        manifest = _safe_load_zip_json(zf, "manifest.json")
        if not isinstance(manifest, dict) or manifest.get("app") != "KARMCHIVE":
            return BackupInspectResponse(
                valid=False,
                file_count=len(zf.infolist()),
                total_uncompressed_bytes=total_uncompressed,
                sha256_checksum=checksum,
                warnings=["Missing valid KARMCHIVE manifest.json."],
            )

        journals = _safe_load_zip_json(zf, "journals/journals.json") or []
        events = _safe_load_zip_json(zf, "calendar/events.json") or []
        meta = _safe_load_zip_json(zf, "metadata/archive_metadata.json") or {}
        places = meta.get("places", []) if isinstance(meta, dict) else []
        people = meta.get("people", []) if isinstance(meta, dict) else []

        if isinstance(manifest.get("warnings"), list):
            warnings.extend([str(w) for w in manifest["warnings"][:10]])

        return BackupInspectResponse(
            valid=True,
            format_version=str(manifest.get("format_version") or "1.0"),
            exported_at=str(manifest.get("exported_at")) if manifest.get("exported_at") else None,
            export_type=str(manifest.get("export_type")) if manifest.get("export_type") else None,
            file_count=len(zf.infolist()),
            total_uncompressed_bytes=total_uncompressed,
            sha256_checksum=checksum,
            manifest_counts={str(k): int(v) for k, v in (manifest.get("item_counts") or {}).items() if isinstance(v, (int, float))},
            restorable_counts={
                "journals": len(journals) if isinstance(journals, list) else 0,
                "events": len(events) if isinstance(events, list) else 0,
                "places": len(places) if isinstance(places, list) else 0,
                "people": len(people) if isinstance(people, list) else 0,
            },
            warnings=warnings,
        )
    finally:
        zf.close()


def restore_from_backup_zip(db: Session, user: User, raw_bytes: bytes) -> BackupRestoreResponse:
    """Non-destructively restore journals, calendar events, places, and people skipping duplicates."""
    zf, _checksum, warnings, _total = _validate_zip_archive(raw_bytes)
    restored_journals = 0
    restored_events = 0
    restored_places = 0
    restored_people = 0
    skipped = 0

    try:
        manifest = _safe_load_zip_json(zf, "manifest.json")
        if not isinstance(manifest, dict) or manifest.get("app") != "KARMCHIVE":
            raise ValueError("Missing valid KARMCHIVE manifest.json.")

        # 1. Journals (skip duplicates matching title + entry_date)
        journals_data = _safe_load_zip_json(zf, "journals/journals.json")
        if isinstance(journals_data, list):
            existing_journals = {
                (j.title.strip().lower(), j.entry_date)
                for j in db.query(JournalEntry).filter(JournalEntry.user_id == user.id, JournalEntry.deleted_at.is_(None)).all()
            }
            for item in journals_data:
                if not isinstance(item, dict):
                    continue
                try:
                    entry_date = date.fromisoformat(str(item["entry_date"]))
                except Exception:
                    warnings.append("Skipped a journal entry with an invalid date.")
                    continue
                title = str(item.get("title") or "Untitled Entry").strip()[:240] or "Untitled Entry"
                key = (title.lower(), entry_date)
                if key in existing_journals:
                    skipped += 1
                    continue
                raw_html = str(item.get("content_html") or "")
                if not raw_html and item.get("content_text"):
                    raw_html = f"<p>{str(item['content_text'])}</p>"
                clean_html, plain_text = sanitize_journal_html(raw_html)
                db.add(
                    JournalEntry(
                        user_id=user.id,
                        title=title,
                        content_html=clean_html,
                        content_text=plain_text,
                        entry_date=entry_date,
                        mood=str(item["mood"])[:32] if item.get("mood") else None,
                        prompt_used=str(item["prompt_used"])[:200] if item.get("prompt_used") else None,
                        tags=[str(t)[:40] for t in (item.get("tags") or []) if str(t).strip()][:30],
                        location_label=str(item["location_label"])[:200] if item.get("location_label") else None,
                        is_private=bool(item.get("is_private", True)),
                        is_favorite=bool(item.get("is_favorite", False)),
                        is_draft=bool(item.get("is_draft", False)),
                    )
                )
                existing_journals.add(key)
                restored_journals += 1

        # 2. Calendar Events (skip duplicates matching title + event_date)
        events_data = _safe_load_zip_json(zf, "calendar/events.json")
        if isinstance(events_data, list):
            existing_events = {
                (e.title.strip().lower(), e.event_date)
                for e in db.query(CalendarEvent).filter(CalendarEvent.user_id == user.id).all()
            }
            for item in events_data:
                if not isinstance(item, dict):
                    continue
                try:
                    ev_date = date.fromisoformat(str(item["event_date"]))
                except Exception:
                    warnings.append("Skipped a calendar event with an invalid date.")
                    continue
                title = str(item.get("title") or "").strip()[:200]
                if not title:
                    continue
                key = (title.lower(), ev_date)
                if key in existing_events:
                    skipped += 1
                    continue
                ev_type = str(item.get("event_type") or "reminder")
                if ev_type not in EVENT_TYPES:
                    ev_type = "reminder"
                end_date = None
                if item.get("end_date"):
                    try:
                        end_date = date.fromisoformat(str(item["end_date"]))
                    except Exception:
                        end_date = None
                db.add(
                    CalendarEvent(
                        user_id=user.id,
                        title=title,
                        description=str(item["description"]) if item.get("description") else None,
                        event_type=ev_type,
                        event_date=ev_date,
                        end_date=end_date,
                        event_time=str(item["event_time"])[:10] if item.get("event_time") else None,
                        is_all_day=bool(item.get("is_all_day", True)),
                        is_recurring_yearly=bool(item.get("is_recurring_yearly", False)),
                        location_label=str(item["location_label"])[:200] if item.get("location_label") else None,
                        tags=[str(t)[:40] for t in (item.get("tags") or []) if str(t).strip()][:30],
                        color=str(item.get("color") or "walnut")[:24],
                        is_favorite=bool(item.get("is_favorite", False)),
                    )
                )
                existing_events.add(key)
                restored_events += 1

        # 3. Places & People from metadata/archive_metadata.json
        meta = _safe_load_zip_json(zf, "metadata/archive_metadata.json")
        if isinstance(meta, dict):
            places_data = meta.get("places")
            if isinstance(places_data, list):
                existing_places = {
                    (p.name.strip().lower(), (p.address_label or "").strip().lower())
                    for p in db.query(SavedPlace).filter(SavedPlace.user_id == user.id).all()
                }
                for item in places_data:
                    if not isinstance(item, dict):
                        continue
                    name = str(item.get("name") or "").strip()[:200]
                    if not name:
                        continue
                    addr = str(item.get("address_label") or "").strip()[:255] or None
                    key = (name.lower(), (addr or "").lower())
                    if key in existing_places:
                        skipped += 1
                        continue
                    visited_d = None
                    if item.get("visited_date"):
                        try:
                            visited_d = date.fromisoformat(str(item["visited_date"]))
                        except Exception:
                            visited_d = None
                    db.add(
                        SavedPlace(
                            user_id=user.id,
                            name=name,
                            description=str(item["description"]) if item.get("description") else None,
                            address_label=addr,
                            latitude=float(item["latitude"]) if item.get("latitude") is not None else None,
                            longitude=float(item["longitude"]) if item.get("longitude") is not None else None,
                            has_visited=bool(item.get("has_visited", False)),
                            visited_date=visited_d,
                            travel_notes=str(item["travel_notes"]) if item.get("travel_notes") else None,
                            travel_collection=str(item["travel_collection"])[:120] if item.get("travel_collection") else None,
                            tags=[str(t)[:40] for t in (item.get("tags") or []) if str(t).strip()][:30],
                            is_favorite=bool(item.get("is_favorite", False)),
                        )
                    )
                    existing_places.add(key)
                    restored_places += 1

            people_data = meta.get("people")
            if isinstance(people_data, list):
                existing_people = {
                    (p.name.strip().lower(), p.birthday)
                    for p in db.query(Person).filter(Person.user_id == user.id).all()
                }
                for item in people_data:
                    if not isinstance(item, dict):
                        continue
                    name = str(item.get("name") or "").strip()[:160]
                    if not name:
                        continue
                    bday = None
                    if item.get("birthday"):
                        try:
                            bday = date.fromisoformat(str(item["birthday"]))
                        except Exception:
                            bday = None
                    key = (name.lower(), bday)
                    if key in existing_people:
                        skipped += 1
                        continue
                    db.add(
                        Person(
                            user_id=user.id,
                            name=name,
                            relationship_label=str(item["relationship_label"])[:80] if item.get("relationship_label") else None,
                            birthday=bday,
                            important_dates=list(item.get("important_dates") or []),
                            notes=str(item["notes"]) if item.get("notes") else None,
                            tags=[str(t)[:40] for t in (item.get("tags") or []) if str(t).strip()][:30],
                            is_favorite=bool(item.get("is_favorite", False)),
                        )
                    )
                    existing_people.add(key)
                    restored_people += 1

        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        zf.close()

    return BackupRestoreResponse(
        restored_journals=restored_journals,
        restored_events=restored_events,
        restored_places=restored_places,
        restored_people=restored_people,
        skipped_duplicates=skipped,
        warnings=warnings,
    )
