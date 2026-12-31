import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.archive import Album, MediaItem
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin

DEFAULT_DOCUMENT_CATEGORIES: list[str] = [
    "Certificates",
    "School",
    "Identification",
    "Receipts",
    "Financial",
    "Medical",
    "Legal",
    "Personal",
]


class Person(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "people"
    __table_args__ = (
        Index("ix_people_user_name", "user_id", "name"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    relationship_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    birthday: Mapped[date | None] = mapped_column(Date, nullable=True)
    important_dates: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    avatar_storage_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    avatar_thumb_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    avatar_size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    media_links: Mapped[list["PersonMedia"]] = relationship(
        back_populates="person", cascade="all, delete-orphan", passive_deletes=True
    )
    album_links: Mapped[list["PersonAlbum"]] = relationship(
        back_populates="person", cascade="all, delete-orphan", passive_deletes=True
    )


class PersonMedia(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "person_media"
    __table_args__ = (UniqueConstraint("person_id", "media_id", name="uq_person_media_pair"),)

    person_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("people.id", ondelete="CASCADE"), index=True, nullable=False
    )
    media_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("media_items.id", ondelete="CASCADE"), index=True, nullable=False
    )

    person: Mapped[Person] = relationship(back_populates="media_links")
    media: Mapped[MediaItem] = relationship()


class PersonAlbum(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "person_albums"
    __table_args__ = (UniqueConstraint("person_id", "album_id", name="uq_person_album_pair"),)

    person_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("people.id", ondelete="CASCADE"), index=True, nullable=False
    )
    album_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("albums.id", ondelete="CASCADE"), index=True, nullable=False
    )

    person: Mapped[Person] = relationship(back_populates="album_links")
    album: Mapped[Album] = relationship()


class SavedPlace(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "saved_places"
    __table_args__ = (
        Index("ix_saved_places_user_visited", "user_id", "has_visited"),
        Index("ix_saved_places_user_collection", "user_id", "travel_collection"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    address_label: Mapped[str | None] = mapped_column(String(255), nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    has_visited: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    visited_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    travel_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    travel_collection: Mapped[str | None] = mapped_column(String(120), nullable=True)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    media_links: Mapped[list["PlaceMedia"]] = relationship(
        back_populates="place", cascade="all, delete-orphan", passive_deletes=True
    )


class PlaceMedia(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "place_media"
    __table_args__ = (UniqueConstraint("place_id", "media_id", name="uq_place_media_pair"),)

    place_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("saved_places.id", ondelete="CASCADE"), index=True, nullable=False
    )
    media_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("media_items.id", ondelete="CASCADE"), index=True, nullable=False
    )

    place: Mapped[SavedPlace] = relationship(back_populates="media_links")
    media: Mapped[MediaItem] = relationship()


class FutureLetter(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "future_letters"
    __table_args__ = (
        Index("ix_future_letters_user_unlock", "user_id", "unlock_date"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    body_html: Mapped[str] = mapped_column(Text, nullable=False, default="")
    body_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    unlock_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    written_date: Mapped[date] = mapped_column(Date, nullable=False)
    opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    media_links: Mapped[list["LetterMedia"]] = relationship(
        back_populates="letter", cascade="all, delete-orphan", passive_deletes=True
    )


class LetterMedia(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "letter_media"
    __table_args__ = (UniqueConstraint("letter_id", "media_id", name="uq_letter_media_pair"),)

    letter_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("future_letters.id", ondelete="CASCADE"), index=True, nullable=False
    )
    media_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("media_items.id", ondelete="CASCADE"), index=True, nullable=False
    )

    letter: Mapped[FutureLetter] = relationship(back_populates="media_links")
    media: Mapped[MediaItem] = relationship()


class DocumentItem(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "documents"
    __table_args__ = (
        Index("ix_documents_user_deleted", "user_id", "deleted_at"),
        Index("ix_documents_user_category", "user_id", "category"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False)
    category: Mapped[str] = mapped_column(String(64), default="Personal", nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    storage_key: Mapped[str] = mapped_column(String(512), unique=True, nullable=False)
    is_sensitive: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_encrypted: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
