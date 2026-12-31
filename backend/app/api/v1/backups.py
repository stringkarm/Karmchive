import uuid

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import bearer_scheme, get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import decode_token, ensure_utc, utcnow, verify_resource_signature
from app.core.storage import get_storage_provider
from app.models.archive import Album
from app.models.backup import BackupJob
from app.models.user import User, UserSession
from app.schemas.auth import MessageResponse
from app.schemas.backup import (
    BackupCreateRequest,
    BackupInspectResponse,
    BackupJobResponse,
    BackupOverviewResponse,
    BackupRestoreResponse,
)
from app.services.backup_service import (
    compute_storage_overview,
    execute_backup_job,
    inspect_backup_zip,
    reconcile_user_storage,
    restore_from_backup_zip,
    serialize_backup_job,
)
from app.services.user_service import log_activity

router = APIRouter(prefix="/backups", tags=["Backup & Export"])

MAX_RESTORE_ZIP_BYTES = 50 * 1024 * 1024  # 50 MiB upload guard


def _export_label(export_type: str, album_title: str | None = None) -> str:
    labels = {
        "full_archive": "Complete KARMCHIVE Backup",
        "album": f"Album Export — {album_title or 'Collection'}",
        "journals": "Journal Entries Export",
        "calendar": "Memory Calendar Export (.ics + JSON)",
        "documents": "Documents Archive Export",
        "metadata": "Archive Metadata Export",
    }
    return labels.get(export_type, "Archive Export")[:200]


@router.get("/overview", response_model=BackupOverviewResponse)
def get_backup_overview(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BackupOverviewResponse:
    return compute_storage_overview(db, user)


@router.post("/reconcile-storage", response_model=BackupOverviewResponse)
def trigger_reconcile_storage(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BackupOverviewResponse:
    total = reconcile_user_storage(db, user)
    log_activity(
        db,
        user_id=user.id,
        action="storage.reconciled",
        entity_type="storage",
        entity_id=str(user.id),
        summary=f"Recalculated storage usage ({total} bytes)",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return compute_storage_overview(db, user)


@router.get("", response_model=list[BackupJobResponse])
def list_backup_jobs(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[BackupJobResponse]:
    jobs = (
        db.query(BackupJob)
        .filter(BackupJob.user_id == user.id)
        .order_by(BackupJob.created_at.desc())
        .limit(50)
        .all()
    )
    return [serialize_backup_job(j) for j in jobs]


@router.post("", response_model=BackupJobResponse, status_code=status.HTTP_202_ACCEPTED)
def create_backup_job(
    body: BackupCreateRequest,
    background_tasks: BackgroundTasks,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BackupJobResponse:
    album_title: str | None = None
    if body.export_type == "album":
        if not body.album_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="album_id is required for album exports.",
            )
        album = (
            db.query(Album)
            .filter(Album.id == body.album_id, Album.user_id == user.id, Album.deleted_at.is_(None))
            .first()
        )
        if not album:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Album not found.")
        album_title = album.title

    options = {
        "album_id": str(body.album_id) if body.album_id else None,
        "include_media": body.include_media,
        "include_documents": body.include_documents,
        "include_vault_ciphertext": body.include_vault_ciphertext,
        "include_trash": body.include_trash,
    }
    job = BackupJob(
        user_id=user.id,
        export_type=body.export_type,
        status="pending",
        label=_export_label(body.export_type, album_title),
        options_json=options,
    )
    db.add(job)
    db.flush()

    log_activity(
        db,
        user_id=user.id,
        action="backup.requested",
        entity_type="backup",
        entity_id=str(job.id),
        summary=f"Requested {body.export_type} backup export",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(job)

    # Bind background sessionmaker to current engine so SQLite tests & Postgres prod share the exact DB.
    session_factory = sessionmaker(bind=db.get_bind(), autocommit=False, autoflush=False)
    background_tasks.add_task(execute_backup_job, job.id, session_factory)

    return serialize_backup_job(job)


@router.post("/inspect", response_model=BackupInspectResponse)
async def inspect_backup_upload(
    file: UploadFile = File(...),
    _user: User = Depends(get_current_user),
) -> BackupInspectResponse:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded backup file is empty.")
    if len(raw) > MAX_RESTORE_ZIP_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Backup inspection file exceeds 50 MB upload limit.",
        )
    try:
        return inspect_backup_zip(raw)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/restore", response_model=BackupRestoreResponse)
async def restore_backup_upload(
    request: Request,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BackupRestoreResponse:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded backup file is empty.")
    if len(raw) > MAX_RESTORE_ZIP_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Backup restore file exceeds 50 MB upload limit.",
        )
    try:
        result = restore_from_backup_zip(db, user, raw)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    log_activity(
        db,
        user_id=user.id,
        action="backup.restored",
        entity_type="backup",
        entity_id=str(user.id),
        summary=(
            f"Restored backup records: {result.restored_journals} journals, "
            f"{result.restored_events} events, {result.restored_places} places, "
            f"{result.restored_people} people ({result.skipped_duplicates} skipped)"
        ),
        ip_address=get_client_ip(request),
    )
    db.commit()
    return result


@router.get("/{job_id}", response_model=BackupJobResponse)
def get_backup_job(
    job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BackupJobResponse:
    job = db.query(BackupJob).filter(BackupJob.id == job_id, BackupJob.user_id == user.id).first()
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup job not found.")
    return serialize_backup_job(job)


@router.get("/{job_id}/download")
def download_backup_job(
    job_id: uuid.UUID,
    uid: str | None = Query(default=None),
    exp: int | None = Query(default=None),
    sig: str | None = Query(default=None),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> Response:
    authorized_user_id: uuid.UUID | None = None

    if uid and exp is not None and sig:
        try:
            parsed_uid = uuid.UUID(uid)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid download signature.")
        if not verify_resource_signature("backup", job_id, parsed_uid, "download", exp, sig):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid or expired download link.")
        authorized_user_id = parsed_uid
    elif credentials and credentials.credentials:
        try:
            payload = decode_token(credentials.credentials, expected_type="access")
            sub = uuid.UUID(str(payload["sub"]))
            sid = uuid.UUID(str(payload["sid"]))
        except Exception:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid access token.")
        sess = (
            db.query(UserSession)
            .filter(UserSession.id == sid, UserSession.user_id == sub, UserSession.revoked_at.is_(None))
            .first()
        )
        if not sess:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired or revoked.")
        authorized_user_id = sub
    else:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")

    job = db.query(BackupJob).filter(BackupJob.id == job_id, BackupJob.user_id == authorized_user_id).first()
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup job not found.")
    if job.status != "completed" or not job.storage_key:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Backup export is not ready for download.")
    if job.expires_at and ensure_utc(job.expires_at) <= utcnow():
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="This backup export has expired.")

    storage = get_storage_provider()
    try:
        raw_bytes, content_type = storage.get_object("originals", job.storage_key)
    except FileNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup archive file not found in storage.")

    headers = {
        "Content-Disposition": f'attachment; filename="{job.filename or "karmchive_backup.zip"}"',
        "Cache-Control": "no-store",
    }
    if job.sha256_checksum:
        headers["X-Content-SHA256"] = job.sha256_checksum
    return Response(content=raw_bytes, media_type=content_type or "application/zip", headers=headers)


@router.delete("/{job_id}", response_model=MessageResponse)
def delete_backup_job(
    job_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    job = db.query(BackupJob).filter(BackupJob.id == job_id, BackupJob.user_id == user.id).first()
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup job not found.")

    if job.storage_key:
        try:
            get_storage_provider().delete_object("originals", job.storage_key)
        except Exception:
            pass

    label = job.label
    db.delete(job)
    log_activity(
        db,
        user_id=user.id,
        action="backup.deleted",
        entity_type="backup",
        entity_id=str(job_id),
        summary=f"Deleted backup export: {label}",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Backup export deleted.")
