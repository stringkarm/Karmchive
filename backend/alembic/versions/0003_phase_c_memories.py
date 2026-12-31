"""Phase C memories schema: journal_entries, journal_media, calendar_events.

Revision ID: 0003_phase_c_memories
Revises: 0002_phase_b_core_archive
Create Date: 2026-12-30 23:10:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003_phase_c_memories"
down_revision: Union[str, None] = "0002_phase_b_core_archive"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "journal_entries",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=240), nullable=False, server_default="Untitled Entry"),
        sa.Column("content_html", sa.Text(), nullable=False, server_default=""),
        sa.Column("content_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("entry_date", sa.Date(), nullable=False),
        sa.Column("mood", sa.String(length=32), nullable=True),
        sa.Column("prompt_used", sa.String(length=200), nullable=True),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("location_label", sa.String(length=200), nullable=True),
        sa.Column("is_private", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_draft", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_journal_entries_user_id", "journal_entries", ["user_id"], unique=False)
    op.create_index("ix_journal_entries_entry_date", "journal_entries", ["entry_date"], unique=False)
    op.create_index("ix_journal_entries_user_deleted", "journal_entries", ["user_id", "deleted_at"], unique=False)
    op.create_index("ix_journal_entries_user_date", "journal_entries", ["user_id", "entry_date"], unique=False)
    op.create_index("ix_journal_entries_user_mood", "journal_entries", ["user_id", "mood"], unique=False)

    op.create_table(
        "journal_media",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "journal_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("journal_entries.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "media_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("media_items.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.UniqueConstraint("journal_id", "media_id", name="uq_journal_media_pair"),
    )
    op.create_index("ix_journal_media_journal_id", "journal_media", ["journal_id"], unique=False)
    op.create_index("ix_journal_media_media_id", "journal_media", ["media_id"], unique=False)
    op.create_index("ix_journal_media_journal_pos", "journal_media", ["journal_id", "position"], unique=False)

    op.create_table(
        "calendar_events",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("event_type", sa.String(length=32), nullable=False, server_default="reminder"),
        sa.Column("event_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("event_time", sa.String(length=10), nullable=True),
        sa.Column("is_all_day", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_recurring_yearly", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("location_label", sa.String(length=200), nullable=True),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("color", sa.String(length=24), nullable=False, server_default="walnut"),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "event_type IN ('birthday', 'anniversary', 'special_occasion', 'reminder', 'deadline', 'travel', 'milestone', 'note')",
            name="ck_calendar_events_type",
        ),
    )
    op.create_index("ix_calendar_events_user_id", "calendar_events", ["user_id"], unique=False)
    op.create_index("ix_calendar_events_event_date", "calendar_events", ["event_date"], unique=False)
    op.create_index("ix_calendar_events_user_date", "calendar_events", ["user_id", "event_date"], unique=False)
    op.create_index("ix_calendar_events_user_type", "calendar_events", ["user_id", "event_type"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_calendar_events_user_type", table_name="calendar_events")
    op.drop_index("ix_calendar_events_user_date", table_name="calendar_events")
    op.drop_index("ix_calendar_events_event_date", table_name="calendar_events")
    op.drop_index("ix_calendar_events_user_id", table_name="calendar_events")
    op.drop_table("calendar_events")

    op.drop_index("ix_journal_media_journal_pos", table_name="journal_media")
    op.drop_index("ix_journal_media_media_id", table_name="journal_media")
    op.drop_index("ix_journal_media_journal_id", table_name="journal_media")
    op.drop_table("journal_media")

    op.drop_index("ix_journal_entries_user_mood", table_name="journal_entries")
    op.drop_index("ix_journal_entries_user_date", table_name="journal_entries")
    op.drop_index("ix_journal_entries_user_deleted", table_name="journal_entries")
    op.drop_index("ix_journal_entries_entry_date", table_name="journal_entries")
    op.drop_index("ix_journal_entries_user_id", table_name="journal_entries")
    op.drop_table("journal_entries")
