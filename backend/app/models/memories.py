import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.archive import MediaItem
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

JOURNAL_PROMPTS: list[str] = [
    "What made you happy today?",
    "What happened today?",
    "What do you want to remember?",
    "Who made your day special?",
    "What did you learn?",
    "What are you grateful for?",
    "What would you tell your future self?",
]

EVENT_TYPES: tuple[str, ...] = (
    "birthday",
    "anniversary",
    "special_occasion",
    "reminder",
    "deadline",
    "travel",
    "milestone",
    "note",
)


class JournalEntry(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "journal_entries"
    __table_args__ = (
        Index("ix_journal_entries_user_deleted", "user_id", "deleted_at"),
        Index("ix_journal_entries_user_date", "user_id", "entry_date"),
        Index("ix_journal_entries_user_mood", "user_id", "mood"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False, default="Untitled Entry")
    content_html: Mapped[str] = mapped_column(Text, nullable=False, default="")
    content_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    entry_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    mood: Mapped[str | None] = mapped_column(String(32), nullable=True)
    prompt_used: Mapped[str | None] = mapped_column(String(200), nullable=True)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    location_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    is_private: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_draft: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    media_links: Mapped[list["JournalMedia"]] = relationship(
        back_populates="journal",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="JournalMedia.position.asc()",
    )


class JournalMedia(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "journal_media"
    __table_args__ = (
        UniqueConstraint("journal_id", "media_id", name="uq_journal_media_pair"),
        Index("ix_journal_media_journal_pos", "journal_id", "position"),
    )

    journal_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("journal_entries.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    media_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("media_items.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    journal: Mapped[JournalEntry] = relationship(back_populates="media_links")
    media: Mapped[MediaItem] = relationship()


class CalendarEvent(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "calendar_events"
    __table_args__ = (
        CheckConstraint(
            "event_type IN ('birthday', 'anniversary', 'special_occasion', 'reminder', 'deadline', 'travel', 'milestone', 'note')",
            name="ck_calendar_events_type",
        ),
        Index("ix_calendar_events_user_date", "user_id", "event_date"),
        Index("ix_calendar_events_user_type", "user_id", "event_type"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    event_type: Mapped[str] = mapped_column(String(32), default="reminder", nullable=False)
    event_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    event_time: Mapped[str | None] = mapped_column(String(10), nullable=True)
    is_all_day: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_recurring_yearly: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    location_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="walnut", nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
