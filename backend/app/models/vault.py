from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column
import uuid

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

VAULT_CATEGORIES: tuple[str, ...] = (
    "login",
    "recovery_codes",
    "secure_note",
    "card",
    "identity",
    "other",
)


class VaultConfig(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Per-user zero-knowledge vault cryptographic envelope.

    The server stores ONLY salts, iteration count, and DEKs wrapped by the
    user's client-derived Master Passphrase KEK and offline Recovery Key KEK.
    The plaintext passphrase, recovery key, and unwrapped DEK NEVER leave the browser.
    """

    __tablename__ = "vault_configs"
    __table_args__ = (
        CheckConstraint("kdf_iterations >= 100000", name="ck_vault_configs_kdf_iters"),
        CheckConstraint(
            "auto_lock_minutes >= 1 AND auto_lock_minutes <= 60",
            name="ck_vault_configs_autolock",
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    kdf_algorithm: Mapped[str] = mapped_column(String(32), default="PBKDF2-SHA256", nullable=False)
    kdf_iterations: Mapped[int] = mapped_column(Integer, default=600000, nullable=False)
    kdf_salt_b64: Mapped[str] = mapped_column(String(128), nullable=False)

    wrapped_key_passphrase_b64: Mapped[str] = mapped_column(Text, nullable=False)
    wrapped_key_passphrase_iv_b64: Mapped[str] = mapped_column(String(64), nullable=False)

    recovery_salt_b64: Mapped[str] = mapped_column(String(128), nullable=False)
    wrapped_key_recovery_b64: Mapped[str] = mapped_column(Text, nullable=False)
    wrapped_key_recovery_iv_b64: Mapped[str] = mapped_column(String(64), nullable=False)

    key_verifier_ciphertext_b64: Mapped[str] = mapped_column(Text, nullable=False)
    key_verifier_iv_b64: Mapped[str] = mapped_column(String(64), nullable=False)

    auto_lock_minutes: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    crypto_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


class VaultItem(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Opaque client-side AES-256-GCM encrypted vault record."""

    __tablename__ = "vault_items"
    __table_args__ = (
        CheckConstraint(
            "category IN ('login', 'recovery_codes', 'secure_note', 'card', 'identity', 'other')",
            name="ck_vault_items_category",
        ),
        Index("ix_vault_items_user_cat", "user_id", "category"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    category: Mapped[str] = mapped_column(String(32), default="login", nullable=False)
    ciphertext_b64: Mapped[str] = mapped_column(Text, nullable=False)
    iv_b64: Mapped[str] = mapped_column(String(64), nullable=False)
    crypto_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
