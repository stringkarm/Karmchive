"""Phase H collaboration and notifications schema.

Revision ID: 0008_phase_h_collab_notifications
Revises: 0007_phase_g_backup_exports
Create Date: 2026-12-31 13:26:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0008_phase_h_collab_notifications"
down_revision: Union[str, None] = "0007_phase_g_backup_exports"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "album_collaborators",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("album_id", sa.Uuid(as_uuid=True), sa.ForeignKey("albums.id", ondelete="CASCADE"), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("invited_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("invited_email", sa.String(length=320), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False, server_default="viewer"),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="pending"),
        sa.Column("invited_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("role IN ('viewer', 'editor')", name="ck_album_collab_role"),
        sa.CheckConstraint("status IN ('pending', 'accepted', 'revoked')", name="ck_album_collab_status"),
        sa.UniqueConstraint("album_id", "invited_email", name="uq_album_collab_album_email"),
    )
    op.create_index("ix_album_collaborators_album_id", "album_collaborators", ["album_id"])
    op.create_index("ix_album_collaborators_owner_user_id", "album_collaborators", ["owner_user_id"])
    op.create_index("ix_album_collaborators_invited_user_id", "album_collaborators", ["invited_user_id"])
    op.create_index("ix_album_collaborators_invited_email", "album_collaborators", ["invited_email"])
    op.create_index("ix_album_collab_user_status", "album_collaborators", ["invited_user_id", "status"])
    op.create_index("ix_album_collab_album_status", "album_collaborators", ["album_id", "status"])

    op.create_table(
        "album_share_links",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("album_id", sa.Uuid(as_uuid=True), sa.ForeignKey("albums.id", ondelete="CASCADE"), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("token", sa.String(length=96), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=True),
        sa.Column("allow_download", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("view_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("view_count >= 0", name="ck_album_share_links_views_nonneg"),
    )
    op.create_index("ix_album_share_links_album_id", "album_share_links", ["album_id"])
    op.create_index("ix_album_share_links_owner_user_id", "album_share_links", ["owner_user_id"])
    op.create_index("ix_album_share_links_token", "album_share_links", ["token"], unique=True)

    op.create_table(
        "notifications",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("action_url", sa.String(length=300), nullable=True),
        sa.Column("dedupe_key", sa.String(length=160), nullable=True),
        sa.Column("is_read", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "category IN ('birthday', 'anniversary', 'reminder', 'letter_unlock', 'backup', 'storage_warning', 'shared_invite', 'system')",
            name="ck_notifications_category",
        ),
        sa.UniqueConstraint("user_id", "dedupe_key", name="uq_notifications_user_dedupe"),
    )
    op.create_index("ix_notifications_user_id", "notifications", ["user_id"])
    op.create_index("ix_notifications_user_read_created", "notifications", ["user_id", "is_read", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_notifications_user_read_created", table_name="notifications")
    op.drop_index("ix_notifications_user_id", table_name="notifications")
    op.drop_table("notifications")

    op.drop_index("ix_album_share_links_token", table_name="album_share_links")
    op.drop_index("ix_album_share_links_owner_user_id", table_name="album_share_links")
    op.drop_index("ix_album_share_links_album_id", table_name="album_share_links")
    op.drop_table("album_share_links")

    op.drop_index("ix_album_collab_album_status", table_name="album_collaborators")
    op.drop_index("ix_album_collab_user_status", table_name="album_collaborators")
    op.drop_index("ix_album_collaborators_invited_email", table_name="album_collaborators")
    op.drop_index("ix_album_collaborators_invited_user_id", table_name="album_collaborators")
    op.drop_index("ix_album_collaborators_owner_user_id", table_name="album_collaborators")
    op.drop_index("ix_album_collaborators_album_id", table_name="album_collaborators")
    op.drop_table("album_collaborators")
