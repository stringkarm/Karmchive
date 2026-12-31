"""Phase F recap schema: recap_snapshots.

Revision ID: 0006_phase_f_recap
Revises: 0005_phase_e_private_vault
Create Date: 2026-12-31 13:15:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0006_phase_f_recap"
down_revision: Union[str, None] = "0005_phase_e_private_vault"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "recap_snapshots",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("period_type", sa.String(length=16), nullable=False),
        sa.Column("title", sa.String(length=180), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=False),
        sa.Column("share_token", sa.String(length=96), nullable=True),
        sa.Column("share_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("generated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "period_type IN ('monthly', 'yearly', 'custom')",
            name="ck_recap_snapshots_period_type",
        ),
    )
    op.create_index("ix_recap_snapshots_user_id", "recap_snapshots", ["user_id"])
    op.create_index(
        "ix_recap_snapshots_user_period",
        "recap_snapshots",
        ["user_id", "period_type", "start_date", "end_date"],
    )
    op.create_index("ix_recap_snapshots_share_token", "recap_snapshots", ["share_token"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_recap_snapshots_share_token", table_name="recap_snapshots")
    op.drop_index("ix_recap_snapshots_user_period", table_name="recap_snapshots")
    op.drop_index("ix_recap_snapshots_user_id", table_name="recap_snapshots")
    op.drop_table("recap_snapshots")
