import os
from collections.abc import Generator
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import NullPool

from app.core.config import get_settings


class Base(DeclarativeBase):
    """Base declarative class for all KARMCHIVE SQLAlchemy models."""


def _is_sqlite(database_url: str) -> bool:
    return database_url.startswith("sqlite")


def normalize_database_url(database_url: str) -> str:
    """Normalize Postgres DSNs for psycopg3 and strip unsupported pooler query params."""
    url = database_url.strip()
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]

    if not _is_sqlite(url) and "?" in url:
        parts = urlsplit(url)
        filtered = [
            (k, v)
            for k, v in parse_qsl(parts.query, keep_blank_values=True)
            if k.lower() not in {"supa", "pgbouncer"}
        ]
        url = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(filtered), parts.fragment))
    return url


def build_engine(database_url: str) -> Engine:
    """Create a configured SQLAlchemy engine for PostgreSQL or SQLite."""
    normalized_url = normalize_database_url(database_url)
    is_sqlite = _is_sqlite(normalized_url)
    is_vercel = bool(os.getenv("VERCEL"))
    is_tx_pooler = ":6543/" in normalized_url

    kwargs: dict[str, Any] = {
        "future": True,
        "pool_pre_ping": not is_sqlite,
    }
    if is_sqlite:
        kwargs["connect_args"] = {"check_same_thread": False}
    else:
        if is_vercel:
            kwargs["poolclass"] = NullPool
        if is_vercel or is_tx_pooler:
            kwargs["connect_args"] = {"prepare_threshold": None}

    eng = create_engine(normalized_url, **kwargs)

    if is_sqlite:

        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return eng


settings = get_settings()
engine = build_engine(settings.resolved_database_url)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, class_=Session)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a scoped database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
