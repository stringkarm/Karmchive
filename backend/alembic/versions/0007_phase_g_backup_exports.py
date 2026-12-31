"""Phase G backup and export schema: backup_jobs.

Revision ID: 0007_phase_g_backup_exports
Revises: 0006_phase_f_recap
Create Date: 2026-12-31 13:20:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0007_phase_g_backup_exports"
down_revision: Union[str, None] = "0006_phase_f_recap"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "backup_jobs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("export_type", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="pending"),
        sa.Column("label", sa.String(length=200), nullable=False),
        sa.Column("options_json", sa.JSON(), nullable=False),
        sa.Column("storage_key", sa.String(length=512), nullable=True),
        sa.Column("filename", sa.String(length=255), nullable=True),
        sa.Column("mime_type", sa.String(length=128), nullable=True),
        sa.Column("file_size_bytes", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("item_counts_json", sa.JSON(), nullable=False),
        sa.Column("sha256_checksum", sa.String(length=64), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "export_type IN ('full_archive', 'album', 'journals', 'calendar', 'documents', 'metadata')",
            name="ck_backup_jobs_export_type",
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'processing', 'completed', 'failed')",
            name="ck_backup_jobs_status",
        ),
        sa.CheckConstraint("file_size_bytes >= 0", name="ck_backup_jobs_size_nonneg"),
    )
    op.create_index("ix_backup_jobs_user_id", "backup_jobs", ["user_id"])
    op.create_index("ix_backup_jobs_user_created", "backup_jobs", ["user_id", "created_at"])
    op.create_index("ix_backup_jobs_user_status", "backup_jobs", ["user_id", "status"])


def downgrade() -> None:
    op.drop_index("ix_backup_jobs_user_status", table_name="backup_jobs")
    op.drop_index("ix_backup_jobs_user_created", table_name="backup_jobs")
    op.drop_index("ix_backup_jobs_user_id", table_name="backup_jobs")
    op.drop_table("backup_jobs")
