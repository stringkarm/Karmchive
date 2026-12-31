"""Phase E private vault schema: vault_configs, vault_items.

Revision ID: 0005_phase_e_private_vault
Revises: 0004_phase_d_personal_features
Create Date: 2026-12-31 13:08:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0005_phase_e_private_vault"
down_revision: Union[str, None] = "0004_phase_d_personal_features"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "vault_configs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kdf_algorithm", sa.String(length=32), nullable=False, server_default="PBKDF2-SHA256"),
        sa.Column("kdf_iterations", sa.Integer(), nullable=False, server_default="600000"),
        sa.Column("kdf_salt_b64", sa.String(length=128), nullable=False),
        sa.Column("wrapped_key_passphrase_b64", sa.Text(), nullable=False),
        sa.Column("wrapped_key_passphrase_iv_b64", sa.String(length=64), nullable=False),
        sa.Column("recovery_salt_b64", sa.String(length=128), nullable=False),
        sa.Column("wrapped_key_recovery_b64", sa.Text(), nullable=False),
        sa.Column("wrapped_key_recovery_iv_b64", sa.String(length=64), nullable=False),
        sa.Column("key_verifier_ciphertext_b64", sa.Text(), nullable=False),
        sa.Column("key_verifier_iv_b64", sa.String(length=64), nullable=False),
        sa.Column("auto_lock_minutes", sa.Integer(), nullable=False, server_default="5"),
        sa.Column("crypto_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kdf_iterations >= 100000", name="ck_vault_configs_kdf_iters"),
        sa.CheckConstraint("auto_lock_minutes >= 1 AND auto_lock_minutes <= 60", name="ck_vault_configs_autolock"),
    )
    op.create_index("ix_vault_configs_user_id", "vault_configs", ["user_id"], unique=True)

    op.create_table(
        "vault_items",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False, server_default="login"),
        sa.Column("ciphertext_b64", sa.Text(), nullable=False),
        sa.Column("iv_b64", sa.String(length=64), nullable=False),
        sa.Column("crypto_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "category IN ('login', 'recovery_codes', 'secure_note', 'card', 'identity', 'other')",
            name="ck_vault_items_category",
        ),
    )
    op.create_index("ix_vault_items_user_id", "vault_items", ["user_id"])
    op.create_index("ix_vault_items_user_cat", "vault_items", ["user_id", "category"])


def downgrade() -> None:
    op.drop_index("ix_vault_items_user_cat", table_name="vault_items")
    op.drop_index("ix_vault_items_user_id", table_name="vault_items")
    op.drop_table("vault_items")
    op.drop_index("ix_vault_configs_user_id", table_name="vault_configs")
    op.drop_table("vault_configs")
