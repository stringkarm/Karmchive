import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import utcnow, verify_password
from app.models.user import User
from app.models.vault import VaultConfig, VaultItem
from app.schemas.auth import MessageResponse
from app.schemas.vault import (
    VaultConfigResponse,
    VaultInitRequest,
    VaultItemCreateRequest,
    VaultItemResponse,
    VaultItemUpdateRequest,
    VaultResetRequest,
    VaultRewrapRequest,
    VaultSettingsUpdateRequest,
)
from app.services.user_service import log_activity

router = APIRouter(prefix="/vault", tags=["Private Vault (Zero-Knowledge)"])


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
    response.headers["Pragma"] = "no-cache"


@router.get("/config", response_model=VaultConfigResponse)
def get_vault_config(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VaultConfigResponse:
    """Return only the authenticated user's cryptographic vault envelope."""
    _no_store(response)
    cfg = db.query(VaultConfig).filter(VaultConfig.user_id == user.id).first()
    item_count = db.query(func.count(VaultItem.id)).filter(VaultItem.user_id == user.id).scalar() or 0
    if cfg is None:
        return VaultConfigResponse(initialized=False, user_id=user.id, item_count=int(item_count))

    return VaultConfigResponse(
        initialized=True,
        user_id=user.id,
        item_count=int(item_count),
        kdf_algorithm=cfg.kdf_algorithm,
        kdf_iterations=cfg.kdf_iterations,
        kdf_salt_b64=cfg.kdf_salt_b64,
        wrapped_key_passphrase_b64=cfg.wrapped_key_passphrase_b64,
        wrapped_key_passphrase_iv_b64=cfg.wrapped_key_passphrase_iv_b64,
        recovery_salt_b64=cfg.recovery_salt_b64,
        wrapped_key_recovery_b64=cfg.wrapped_key_recovery_b64,
        wrapped_key_recovery_iv_b64=cfg.wrapped_key_recovery_iv_b64,
        key_verifier_ciphertext_b64=cfg.key_verifier_ciphertext_b64,
        key_verifier_iv_b64=cfg.key_verifier_iv_b64,
        auto_lock_minutes=cfg.auto_lock_minutes,
        crypto_version=cfg.crypto_version,
    )


@router.post("/init", response_model=VaultConfigResponse, status_code=status.HTTP_201_CREATED)
def init_vault(
    payload: VaultInitRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VaultConfigResponse:
    _no_store(response)
    existing = db.query(VaultConfig.id).filter(VaultConfig.user_id == user.id).first()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Private Vault is already initialized for this account.",
        )

    cfg = VaultConfig(
        user_id=user.id,
        kdf_algorithm=payload.kdf_algorithm,
        kdf_iterations=payload.kdf_iterations,
        kdf_salt_b64=payload.kdf_salt_b64,
        wrapped_key_passphrase_b64=payload.wrapped_key_passphrase_b64,
        wrapped_key_passphrase_iv_b64=payload.wrapped_key_passphrase_iv_b64,
        recovery_salt_b64=payload.recovery_salt_b64,
        wrapped_key_recovery_b64=payload.wrapped_key_recovery_b64,
        wrapped_key_recovery_iv_b64=payload.wrapped_key_recovery_iv_b64,
        key_verifier_ciphertext_b64=payload.key_verifier_ciphertext_b64,
        key_verifier_iv_b64=payload.key_verifier_iv_b64,
        auto_lock_minutes=payload.auto_lock_minutes,
        crypto_version=payload.crypto_version,
    )
    db.add(cfg)
    log_activity(
        db,
        user_id=user.id,
        action="vault.initialized",
        entity_type="vault",
        summary="Initialized zero-knowledge Private Vault",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return get_vault_config(response, user, db)


@router.patch("/rewrap", response_model=VaultConfigResponse)
def rewrap_vault_key(
    payload: VaultRewrapRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VaultConfigResponse:
    """Update the wrapped DEK after a client-side passphrase change or Recovery Key rotation."""
    _no_store(response)
    cfg = db.query(VaultConfig).filter(VaultConfig.user_id == user.id).first()
    if cfg is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vault is not initialized.")

    cfg.kdf_iterations = payload.kdf_iterations
    cfg.kdf_salt_b64 = payload.kdf_salt_b64
    cfg.wrapped_key_passphrase_b64 = payload.wrapped_key_passphrase_b64
    cfg.wrapped_key_passphrase_iv_b64 = payload.wrapped_key_passphrase_iv_b64

    if payload.recovery_salt_b64 and payload.wrapped_key_recovery_b64 and payload.wrapped_key_recovery_iv_b64:
        cfg.recovery_salt_b64 = payload.recovery_salt_b64
        cfg.wrapped_key_recovery_b64 = payload.wrapped_key_recovery_b64
        cfg.wrapped_key_recovery_iv_b64 = payload.wrapped_key_recovery_iv_b64

    cfg.updated_at = utcnow()
    log_activity(
        db,
        user_id=user.id,
        action="vault.passphrase_rotated",
        entity_type="vault",
        summary="Updated Private Vault master key wrapping",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return get_vault_config(response, user, db)


@router.patch("/settings", response_model=VaultConfigResponse)
def update_vault_settings(
    payload: VaultSettingsUpdateRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VaultConfigResponse:
    _no_store(response)
    cfg = db.query(VaultConfig).filter(VaultConfig.user_id == user.id).first()
    if cfg is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vault is not initialized.")
    cfg.auto_lock_minutes = payload.auto_lock_minutes
    cfg.updated_at = utcnow()
    db.commit()
    return get_vault_config(response, user, db)


@router.post("/reset", response_model=MessageResponse)
def reset_vault(
    payload: VaultResetRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Explicit destructive reset for users who lost BOTH their passphrase and Recovery Key."""
    if not verify_password(payload.account_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect account password.")

    db.query(VaultItem).filter(VaultItem.user_id == user.id).delete()
    db.query(VaultConfig).filter(VaultConfig.user_id == user.id).delete()
    log_activity(
        db,
        user_id=user.id,
        action="vault.reset",
        entity_type="vault",
        summary="Reset Private Vault and wiped encrypted records",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Private Vault has been reset. You can initialize a new vault anytime.")


@router.get("/items", response_model=list[VaultItemResponse])
def list_vault_items(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[VaultItemResponse]:
    """Return ONLY opaque client-encrypted vault blobs belonging to the authenticated user."""
    _no_store(response)
    rows = (
        db.query(VaultItem)
        .filter(VaultItem.user_id == user.id)
        .order_by(VaultItem.updated_at.desc())
        .all()
    )
    return [
        VaultItemResponse(
            id=r.id,
            category=r.category,  # type: ignore[arg-type]
            ciphertext_b64=r.ciphertext_b64,
            iv_b64=r.iv_b64,
            crypto_version=r.crypto_version,
            is_favorite=bool(r.is_favorite),
            created_at=r.created_at,
            updated_at=r.updated_at,
        )
        for r in rows
    ]


@router.post("/items", response_model=VaultItemResponse, status_code=status.HTTP_201_CREATED)
def create_vault_item(
    payload: VaultItemCreateRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VaultItemResponse:
    _no_store(response)
    cfg = db.query(VaultConfig.id).filter(VaultConfig.user_id == user.id).first()
    if cfg is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Initialize Private Vault first.")

    item = VaultItem(
        user_id=user.id,
        category=payload.category,
        ciphertext_b64=payload.ciphertext_b64,
        iv_b64=payload.iv_b64,
        crypto_version=payload.crypto_version,
        is_favorite=payload.is_favorite,
    )
    db.add(item)
    db.flush()
    # Log action & category ONLY — never secret contents or titles.
    log_activity(
        db,
        user_id=user.id,
        action="vault.item_created",
        entity_type="vault",
        summary=f"Saved encrypted vault record ({item.category.replace('_', ' ')})",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(item)
    return VaultItemResponse(
        id=item.id,
        category=item.category,  # type: ignore[arg-type]
        ciphertext_b64=item.ciphertext_b64,
        iv_b64=item.iv_b64,
        crypto_version=item.crypto_version,
        is_favorite=bool(item.is_favorite),
        created_at=item.created_at,
        updated_at=item.updated_at,
    )


@router.patch("/items/{item_id}", response_model=VaultItemResponse)
def update_vault_item(
    item_id: uuid.UUID,
    payload: VaultItemUpdateRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VaultItemResponse:
    _no_store(response)
    item = db.query(VaultItem).filter(VaultItem.id == item_id, VaultItem.user_id == user.id).first()
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vault record not found.")

    data = payload.model_dump(exclude_unset=True)
    if "category" in data and data["category"] is not None:
        item.category = data["category"]
    if "ciphertext_b64" in data and data["ciphertext_b64"] is not None:
        item.ciphertext_b64 = data["ciphertext_b64"]
    if "iv_b64" in data and data["iv_b64"] is not None:
        item.iv_b64 = data["iv_b64"]
    if "is_favorite" in data and data["is_favorite"] is not None:
        item.is_favorite = bool(data["is_favorite"])
    item.updated_at = utcnow()
    db.commit()
    db.refresh(item)
    return VaultItemResponse(
        id=item.id,
        category=item.category,  # type: ignore[arg-type]
        ciphertext_b64=item.ciphertext_b64,
        iv_b64=item.iv_b64,
        crypto_version=item.crypto_version,
        is_favorite=bool(item.is_favorite),
        created_at=item.created_at,
        updated_at=item.updated_at,
    )


@router.delete("/items/{item_id}", response_model=MessageResponse)
def delete_vault_item(
    item_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Permanently delete a vault item (never sent to ordinary Trash)."""
    item = db.query(VaultItem).filter(VaultItem.id == item_id, VaultItem.user_id == user.id).first()
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vault record not found.")
    db.delete(item)
    db.commit()
    return MessageResponse(message="Encrypted vault record permanently deleted.")
