"""Phase D personal features: people, places, future letters, documents.

Revision ID: 0004_phase_d_personal_features
Revises: 0003_phase_c_memories
Create Date: 2026-12-30 23:18:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0004_phase_d_personal_features"
down_revision: Union[str, None] = "0003_phase_c_memories"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "people",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("relationship_label", sa.String(length=80), nullable=True),
        sa.Column("birthday", sa.Date(), nullable=True),
        sa.Column("important_dates", sa.JSON(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("avatar_storage_key", sa.String(length=512), nullable=True),
        sa.Column("avatar_thumb_key", sa.String(length=512), nullable=True),
        sa.Column("avatar_size_bytes", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_people_user_id", "people", ["user_id"])
    op.create_index("ix_people_user_name", "people", ["user_id", "name"])

    op.create_table(
        "person_media",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("person_id", sa.Uuid(as_uuid=True), sa.ForeignKey("people.id", ondelete="CASCADE"), nullable=False),
        sa.Column("media_id", sa.Uuid(as_uuid=True), sa.ForeignKey("media_items.id", ondelete="CASCADE"), nullable=False),
        sa.UniqueConstraint("person_id", "media_id", name="uq_person_media_pair"),
    )
    op.create_index("ix_person_media_person_id", "person_media", ["person_id"])
    op.create_index("ix_person_media_media_id", "person_media", ["media_id"])

    op.create_table(
        "person_albums",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("person_id", sa.Uuid(as_uuid=True), sa.ForeignKey("people.id", ondelete="CASCADE"), nullable=False),
        sa.Column("album_id", sa.Uuid(as_uuid=True), sa.ForeignKey("albums.id", ondelete="CASCADE"), nullable=False),
        sa.UniqueConstraint("person_id", "album_id", name="uq_person_album_pair"),
    )
    op.create_index("ix_person_albums_person_id", "person_albums", ["person_id"])
    op.create_index("ix_person_albums_album_id", "person_albums", ["album_id"])

    op.create_table(
        "saved_places",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("address_label", sa.String(length=255), nullable=True),
        sa.Column("latitude", sa.Float(), nullable=True),
        sa.Column("longitude", sa.Float(), nullable=True),
        sa.Column("has_visited", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("visited_date", sa.Date(), nullable=True),
        sa.Column("travel_notes", sa.Text(), nullable=True),
        sa.Column("travel_collection", sa.String(length=120), nullable=True),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_saved_places_user_id", "saved_places", ["user_id"])
    op.create_index("ix_saved_places_user_visited", "saved_places", ["user_id", "has_visited"])
    op.create_index("ix_saved_places_user_collection", "saved_places", ["user_id", "travel_collection"])

    op.create_table(
        "place_media",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("place_id", sa.Uuid(as_uuid=True), sa.ForeignKey("saved_places.id", ondelete="CASCADE"), nullable=False),
        sa.Column("media_id", sa.Uuid(as_uuid=True), sa.ForeignKey("media_items.id", ondelete="CASCADE"), nullable=False),
        sa.UniqueConstraint("place_id", "media_id", name="uq_place_media_pair"),
    )
    op.create_index("ix_place_media_place_id", "place_media", ["place_id"])
    op.create_index("ix_place_media_media_id", "place_media", ["media_id"])

    op.create_table(
        "future_letters",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(length=240), nullable=False),
        sa.Column("body_html", sa.Text(), nullable=False, server_default=""),
        sa.Column("body_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("unlock_date", sa.Date(), nullable=False),
        sa.Column("written_date", sa.Date(), nullable=False),
        sa.Column("opened_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_future_letters_user_id", "future_letters", ["user_id"])
    op.create_index("ix_future_letters_unlock_date", "future_letters", ["unlock_date"])
    op.create_index("ix_future_letters_user_unlock", "future_letters", ["user_id", "unlock_date"])

    op.create_table(
        "letter_media",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("letter_id", sa.Uuid(as_uuid=True), sa.ForeignKey("future_letters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("media_id", sa.Uuid(as_uuid=True), sa.ForeignKey("media_items.id", ondelete="CASCADE"), nullable=False),
        sa.UniqueConstraint("letter_id", "media_id", name="uq_letter_media_pair"),
    )
    op.create_index("ix_letter_media_letter_id", "letter_media", ["letter_id"])
    op.create_index("ix_letter_media_media_id", "letter_media", ["media_id"])

    op.create_table(
        "documents",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(length=240), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("mime_type", sa.String(length=128), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False, server_default="Personal"),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("file_size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("storage_key", sa.String(length=512), nullable=False),
        sa.Column("is_sensitive", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_encrypted", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("storage_key", name="uq_documents_storage_key"),
    )
    op.create_index("ix_documents_user_id", "documents", ["user_id"])
    op.create_index("ix_documents_user_deleted", "documents", ["user_id", "deleted_at"])
    op.create_index("ix_documents_user_category", "documents", ["user_id", "category"])


def downgrade() -> None:
    op.drop_table("documents")
    op.drop_table("letter_media")
    op.drop_table("future_letters")
    op.drop_table("place_media")
    op.drop_table("saved_places")
    op.drop_table("person_albums")
    op.drop_table("person_media")
    op.drop_table("people")
