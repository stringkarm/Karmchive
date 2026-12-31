"""Phase B core archive schema: media_items, albums, album_media.

Revision ID: 0002_phase_b_core_archive
Revises: 0001_phase_a_foundation
Create Date: 2026-12-30 23:05:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0002_phase_b_core_archive"
down_revision: Union[str, None] = "0001_phase_a_foundation"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "media_items",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("media_type", sa.String(length=16), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("mime_type", sa.String(length=128), nullable=False),
        sa.Column("file_size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("thumbnail_size_bytes", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("storage_key", sa.String(length=512), nullable=False),
        sa.Column("thumbnail_key", sa.String(length=512), nullable=True),
        sa.Column("preview_key", sa.String(length=512), nullable=True),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("duration_seconds", sa.Float(), nullable=True),
        sa.Column("caption", sa.String(length=300), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("taken_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("location_label", sa.String(length=200), nullable=True),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("media_type IN ('photo', 'video')", name="ck_media_items_type"),
        sa.CheckConstraint("file_size_bytes >= 0", name="ck_media_items_size_nonneg"),
        sa.CheckConstraint("thumbnail_size_bytes >= 0", name="ck_media_items_thumb_size_nonneg"),
        sa.UniqueConstraint("storage_key", name="uq_media_items_storage_key"),
    )
    op.create_index("ix_media_items_user_id", "media_items", ["user_id"], unique=False)
    op.create_index("ix_media_items_user_deleted", "media_items", ["user_id", "deleted_at"], unique=False)
    op.create_index("ix_media_items_user_taken", "media_items", ["user_id", "taken_at"], unique=False)
    op.create_index("ix_media_items_user_type", "media_items", ["user_id", "media_type"], unique=False)
    op.create_index("ix_media_items_user_favorite", "media_items", ["user_id", "is_favorite"], unique=False)

    op.create_table(
        "albums",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("category", sa.String(length=64), nullable=False, server_default="Personal"),
        sa.Column(
            "cover_media_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("media_items.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("event_date", sa.Date(), nullable=True),
        sa.Column("location_label", sa.String(length=200), nullable=True),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_albums_user_id", "albums", ["user_id"], unique=False)
    op.create_index("ix_albums_user_deleted", "albums", ["user_id", "deleted_at"], unique=False)
    op.create_index("ix_albums_user_category", "albums", ["user_id", "category"], unique=False)

    op.create_table(
        "album_media",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "album_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("albums.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "media_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("media_items.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("album_id", "media_id", name="uq_album_media_pair"),
    )
    op.create_index("ix_album_media_album_id", "album_media", ["album_id"], unique=False)
    op.create_index("ix_album_media_media_id", "album_media", ["media_id"], unique=False)
    op.create_index("ix_album_media_album_pos", "album_media", ["album_id", "position"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_album_media_album_pos", table_name="album_media")
    op.drop_index("ix_album_media_media_id", table_name="album_media")
    op.drop_index("ix_album_media_album_id", table_name="album_media")
    op.drop_table("album_media")

    op.drop_index("ix_albums_user_category", table_name="albums")
    op.drop_index("ix_albums_user_deleted", table_name="albums")
    op.drop_index("ix_albums_user_id", table_name="albums")
    op.drop_table("albums")

    op.drop_index("ix_media_items_user_favorite", table_name="media_items")
    op.drop_index("ix_media_items_user_type", table_name="media_items")
    op.drop_index("ix_media_items_user_taken", table_name="media_items")
    op.drop_index("ix_media_items_user_deleted", table_name="media_items")
    op.drop_index("ix_media_items_user_id", table_name="media_items")
    op.drop_table("media_items")
