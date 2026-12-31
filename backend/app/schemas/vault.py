from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

VaultCategoryLiteral = Literal["login", "recovery_codes", "secure_note", "card", "identity", "other"]


class VaultInitRequest(BaseModel):
    kdf_algorithm: Literal["PBKDF2-SHA256"] = "PBKDF2-SHA256"
    kdf_iterations: int = Field(..., ge=100000, le=5000000)
    kdf_salt_b64: str = Field(..., min_length=12, max_length=128)
    wrapped_key_passphrase_b64: str = Field(..., min_length=16, max_length=2048)
    wrapped_key_passphrase_iv_b64: str = Field(..., min_length=12, max_length=64)
    recovery_salt_b64: str = Field(..., min_length=12, max_length=128)
    wrapped_key_recovery_b64: str = Field(..., min_length=16, max_length=2048)
    wrapped_key_recovery_iv_b64: str = Field(..., min_length=12, max_length=64)
    key_verifier_ciphertext_b64: str = Field(..., min_length=16, max_length=2048)
    key_verifier_iv_b64: str = Field(..., min_length=12, max_length=64)
    auto_lock_minutes: int = Field(default=5, ge=1, le=60)
    crypto_version: int = Field(default=1, ge=1)


class VaultConfigResponse(BaseModel):
    initialized: bool
    user_id: UUID
    item_count: int = 0
    kdf_algorithm: str | None = None
    kdf_iterations: int | None = None
    kdf_salt_b64: str | None = None
    wrapped_key_passphrase_b64: str | None = None
    wrapped_key_passphrase_iv_b64: str | None = None
    recovery_salt_b64: str | None = None
    wrapped_key_recovery_b64: str | None = None
    wrapped_key_recovery_iv_b64: str | None = None
    key_verifier_ciphertext_b64: str | None = None
    key_verifier_iv_b64: str | None = None
    auto_lock_minutes: int = 5
    crypto_version: int = 1


class VaultRewrapRequest(BaseModel):
    kdf_iterations: int = Field(..., ge=100000, le=5000000)
    kdf_salt_b64: str = Field(..., min_length=12, max_length=128)
    wrapped_key_passphrase_b64: str = Field(..., min_length=16, max_length=2048)
    wrapped_key_passphrase_iv_b64: str = Field(..., min_length=12, max_length=64)
    recovery_salt_b64: str | None = Field(default=None, min_length=12, max_length=128)
    wrapped_key_recovery_b64: str | None = Field(default=None, min_length=16, max_length=2048)
    wrapped_key_recovery_iv_b64: str | None = Field(default=None, min_length=12, max_length=64)


class VaultSettingsUpdateRequest(BaseModel):
    auto_lock_minutes: int = Field(..., ge=1, le=60)


class VaultResetRequest(BaseModel):
    account_password: str = Field(..., min_length=1)
    confirmation: Literal["WIPE VAULT"]


class VaultItemCreateRequest(BaseModel):
    category: VaultCategoryLiteral = "login"
    ciphertext_b64: str = Field(..., min_length=16, max_length=250000)
    iv_b64: str = Field(..., min_length=12, max_length=64)
    crypto_version: int = Field(default=1, ge=1)
    is_favorite: bool = False


class VaultItemUpdateRequest(BaseModel):
    category: VaultCategoryLiteral | None = None
    ciphertext_b64: str | None = Field(default=None, min_length=16, max_length=250000)
    iv_b64: str | None = Field(default=None, min_length=12, max_length=64)
    is_favorite: bool | None = None


class VaultItemResponse(BaseModel):
    id: UUID
    category: VaultCategoryLiteral
    ciphertext_b64: str
    iv_b64: str
    crypto_version: int
    is_favorite: bool
    created_at: datetime
    updated_at: datetime
