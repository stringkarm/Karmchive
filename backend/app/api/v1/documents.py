import mimetypes
import time
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.api.deps import bearer_scheme, get_client_ip, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import (
    decode_token,
    decrypt_bytes,
    encrypt_bytes,
    ensure_utc,
    sign_resource_access,
    utcnow,
    verify_resource_signature,
)
from app.core.storage import get_storage_provider
from app.models.personal import DEFAULT_DOCUMENT_CATEGORIES, DocumentItem
from app.models.user import User, UserSession
from app.schemas.auth import MessageResponse
from app.schemas.personal import DocumentListResponse, DocumentResponse, DocumentUpdateRequest
from app.services.media_service import normalize_tags
from app.services.user_service import log_activity

router = APIRouter(prefix="/documents", tags=["Document Archive"])

ALLOWED_DOC_EXTENSIONS = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".txt": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


def _signed_doc_url(doc: DocumentItem, variant: str) -> str:
    exp = int(time.time()) + get_settings().SIGNED_MEDIA_URL_TTL_SECONDS
    sig = sign_resource_access("doc", doc.id, doc.user_id, variant, exp)
    return f"/api/v1/documents/{doc.id}/file/{variant}?uid={doc.user_id}&exp={exp}&sig={sig}"


def serialize_document(doc: DocumentItem) -> DocumentResponse:
    return DocumentResponse(
        id=doc.id,
        title=doc.title,
        original_filename=doc.original_filename,
        mime_type=doc.mime_type,
        category=doc.category,
        description=doc.description,
        tags=list(doc.tags or []),
        file_size_bytes=int(doc.file_size_bytes),
        is_sensitive=bool(doc.is_sensitive),
        is_encrypted=bool(doc.is_encrypted),
        is_favorite=bool(doc.is_favorite),
        preview_url=_signed_doc_url(doc, "preview"),
        download_url=_signed_doc_url(doc, "download"),
        created_at=doc.created_at,
        updated_at=doc.updated_at,
    )


@router.get("/categories", response_model=list[str])
def list_document_categories(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[str]:
    custom = (
        db.query(DocumentItem.category)
        .filter(DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_(None))
        .distinct()
        .all()
    )
    seen = {c.lower() for c in DEFAULT_DOCUMENT_CATEGORIES}
    out = list(DEFAULT_DOCUMENT_CATEGORIES)
    for (cat,) in custom:
        if cat and cat.lower() not in seen:
            seen.add(cat.lower())
            out.append(cat)
    return out


@router.post("/upload", response_model=DocumentResponse, status_code=status.HTTP_201_CREATED)
async def upload_document(
    request: Request,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    category: str = Form(default="Personal"),
    description: str | None = Form(default=None),
    tags: str | None = Form(default=None),
    is_sensitive: bool = Form(default=True),
    is_favorite: bool = Form(default=False),
    replace_existing: bool = Form(default=False),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    settings = get_settings()
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File is empty.")
    if len(raw) > settings.MAX_DOCUMENT_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Document exceeds 25 MB limit.",
        )

    safe_name = Path(file.filename or "document").name[:255]
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_DOC_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported document format ({ext or 'unknown'}). Allowed: PDF, images, TXT, CSV, DOC/DOCX, XLS/XLSX.",
        )

    mime_type = ALLOWED_DOC_EXTENSIONS[ext] or mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
    stored_bytes = encrypt_bytes(raw) if is_sensitive else raw
    stored_size = len(stored_bytes)

    existing_docs = (
        db.query(DocumentItem)
        .filter(DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_(None))
        .all()
    )
    matched_doc = next(
        (
            d
            for d in existing_docs
            if d.original_filename.lower() == safe_name.lower()
            and (int(d.file_size_bytes) == stored_size or int(d.file_size_bytes) == len(raw))
        ),
        None,
    )
    if matched_doc is not None and not replace_existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A document named '{safe_name}' already exists.",
        )

    reclaimed = int(matched_doc.file_size_bytes) if matched_doc is not None else 0
    if int(user.storage_used_bytes) - reclaimed + stored_size > int(user.storage_quota_bytes):
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Storage quota exceeded.",
        )

    storage = get_storage_provider()
    if matched_doc is not None:
        old_key = matched_doc.storage_key
        new_key = (
            f"{user.id}/documents/{matched_doc.id}_{uuid.uuid4().hex[:6]}.bin"
            if is_sensitive
            else f"{user.id}/documents/{matched_doc.id}_{uuid.uuid4().hex[:6]}{ext}"
        )
        storage.put_object(
            "originals",
            new_key,
            stored_bytes,
            "application/octet-stream" if is_sensitive else mime_type,
        )
        try:
            storage.delete_object("originals", old_key)
        except Exception:
            pass
        matched_doc.title = (
            title.strip()[:240]
            if title and title.strip()
            else Path(safe_name).stem[:240] or safe_name
        )
        matched_doc.original_filename = safe_name
        matched_doc.mime_type = mime_type
        matched_doc.category = category.strip()[:64] or "Personal"
        matched_doc.description = description.strip() if description and description.strip() else None
        matched_doc.tags = normalize_tags(tags)
        matched_doc.file_size_bytes = stored_size
        matched_doc.storage_key = new_key
        matched_doc.is_sensitive = bool(is_sensitive)
        matched_doc.is_encrypted = bool(is_sensitive)
        matched_doc.is_favorite = bool(is_favorite)
        user.storage_used_bytes = max(0, int(user.storage_used_bytes) - reclaimed + stored_size)
        log_activity(
            db,
            user_id=user.id,
            action="document.replaced",
            entity_type="document",
            entity_id=str(matched_doc.id),
            summary=f"Replaced document “{matched_doc.title}”",
            ip_address=get_client_ip(request),
        )
        db.commit()
        db.refresh(matched_doc)
        return serialize_document(matched_doc)

    doc_id = uuid.uuid4()
    storage_key = f"{user.id}/documents/{doc_id}.bin" if is_sensitive else f"{user.id}/documents/{doc_id}{ext}"
    storage.put_object(
        "originals",
        storage_key,
        stored_bytes,
        "application/octet-stream" if is_sensitive else mime_type,
    )

    doc = DocumentItem(
        id=doc_id,
        user_id=user.id,
        title=(title.strip()[:240] if title and title.strip() else Path(safe_name).stem[:240] or safe_name),
        original_filename=safe_name,
        mime_type=mime_type,
        category=(category.strip()[:64] or "Personal"),
        description=description.strip() if description and description.strip() else None,
        tags=normalize_tags(tags),
        file_size_bytes=stored_size,
        storage_key=storage_key,
        is_sensitive=bool(is_sensitive),
        is_encrypted=bool(is_sensitive),
        is_favorite=bool(is_favorite),
    )
    db.add(doc)
    user.storage_used_bytes = int(user.storage_used_bytes) + stored_size
    log_activity(
        db,
        user_id=user.id,
        action="document.uploaded",
        entity_type="document",
        entity_id=str(doc.id),
        summary=f"Stored document “{doc.title}”",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(doc)
    return serialize_document(doc)


@router.get("", response_model=DocumentListResponse)
def list_documents(
    q: str | None = Query(default=None),
    category: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    favorite: bool | None = Query(default=None),
    sort: Literal["recent", "name", "size"] = Query(default="recent"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentListResponse:
    rows = (
        db.query(DocumentItem)
        .filter(DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_(None))
        .all()
    )
    tag_map: dict[str, str] = {}
    cat_set = {c.lower(): c for c in DEFAULT_DOCUMENT_CATEGORIES}
    for r in rows:
        for t in r.tags or []:
            tag_map.setdefault(t.lower(), t)
        if r.category:
            cat_set.setdefault(r.category.lower(), r.category)

    filtered = list(rows)
    if category and category.strip().lower() != "all":
        cat_needle = category.strip().lower()
        filtered = [r for r in filtered if r.category.lower() == cat_needle]
    if tag and tag.strip():
        tn = tag.strip().lower()
        filtered = [r for r in filtered if any(t.lower() == tn for t in (r.tags or []))]
    if favorite is not None:
        filtered = [r for r in filtered if bool(r.is_favorite) == favorite]
    if q and q.strip():
        term = q.strip().lower()
        filtered = [
            r
            for r in filtered
            if term in r.title.lower()
            or term in r.original_filename.lower()
            or term in (r.category or "").lower()
            or term in (r.description or "").lower()
            or any(term in t.lower() for t in (r.tags or []))
        ]

    if sort == "name":
        filtered.sort(key=lambda r: r.title.lower())
    elif sort == "size":
        filtered.sort(key=lambda r: int(r.file_size_bytes), reverse=True)
    else:
        filtered.sort(key=lambda r: ensure_utc(r.updated_at).timestamp(), reverse=True)

    return DocumentListResponse(
        items=[serialize_document(r) for r in filtered],
        total=len(filtered),
        available_tags=sorted(tag_map.values(), key=str.lower),
        categories=list(cat_set.values()),
    )


@router.get("/{doc_id}", response_model=DocumentResponse)
def get_document(
    doc_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    doc = (
        db.query(DocumentItem)
        .filter(DocumentItem.id == doc_id, DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_(None))
        .first()
    )
    if doc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    return serialize_document(doc)


@router.patch("/{doc_id}", response_model=DocumentResponse)
def update_document(
    doc_id: uuid.UUID,
    payload: DocumentUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    doc = (
        db.query(DocumentItem)
        .filter(DocumentItem.id == doc_id, DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_(None))
        .first()
    )
    if doc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    data = payload.model_dump(exclude_unset=True)
    if "title" in data and data["title"]:
        doc.title = data["title"].strip()[:240]
    if "category" in data and data["category"]:
        doc.category = data["category"].strip()[:64]
    if "description" in data:
        doc.description = data["description"].strip() if data["description"] else None
    if "tags" in data:
        doc.tags = normalize_tags(data["tags"])
    if "is_favorite" in data and data["is_favorite"] is not None:
        doc.is_favorite = bool(data["is_favorite"])
    doc.updated_at = utcnow()
    db.commit()
    db.refresh(doc)
    return serialize_document(doc)


@router.delete("/{doc_id}", response_model=MessageResponse)
def trash_document(
    doc_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    doc = (
        db.query(DocumentItem)
        .filter(DocumentItem.id == doc_id, DocumentItem.user_id == user.id, DocumentItem.deleted_at.is_(None))
        .first()
    )
    if doc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    doc.deleted_at = utcnow()
    log_activity(
        db,
        user_id=user.id,
        action="document.trashed",
        entity_type="document",
        entity_id=str(doc.id),
        summary=f"Moved document “{doc.title}” to trash",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Document moved to trash. You can restore it within 30 days.")


@router.get("/{doc_id}/file/{variant}")
def serve_document_file(
    doc_id: uuid.UUID,
    variant: Literal["preview", "download"],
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
            if verify_resource_signature("doc", doc_id, u, variant, exp, sig):
                owner_id = u
        except ValueError:
            owner_id = None
    if owner_id is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")

    doc = (
        db.query(DocumentItem)
        .filter(DocumentItem.id == doc_id, DocumentItem.user_id == owner_id)
        .first()
    )
    if doc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    stored, _ = get_storage_provider().get_object("originals", doc.storage_key)
    content = decrypt_bytes(stored) if doc.is_encrypted else stored
    safe_name = doc.original_filename.replace('"', "")
    disposition = "attachment" if variant == "download" else "inline"
    return Response(
        content=content,
        media_type=doc.mime_type,
        headers={
            "Content-Disposition": f'{disposition}; filename="{safe_name}"',
            "Cache-Control": "no-store" if doc.is_sensitive else "private, max-age=300",
        },
    )
