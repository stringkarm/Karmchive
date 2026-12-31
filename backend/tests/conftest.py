import os
from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

os.environ["APP_ENV"] = "test"
os.environ["EMAIL_PROVIDER"] = "dev"
os.environ["STORAGE_PROVIDER"] = "local"
os.environ["SECRET_KEY"] = "test-secret-key-for-karmchive-suite-only-0123456789abcdef"

from app.core.config import get_settings
from app.core.database import Base, get_db
from app.core.email import email_service
from app.core.storage import LocalStorageProvider, set_storage_provider
from app.main import app


@pytest.fixture()
def test_db_engine(tmp_path: Path):
    get_settings.cache_clear()
    storage_dir = tmp_path / "storage"
    set_storage_provider(LocalStorageProvider(storage_dir))

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _enable_fk(dbapi_conn, _rec):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    try:
        yield engine
    finally:
        Base.metadata.drop_all(bind=engine)
        engine.dispose()
        set_storage_provider(None)
        email_service.clear_outbox()


@pytest.fixture()
def db_session(test_db_engine) -> Generator[Session, None, None]:
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_db_engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(test_db_engine) -> Generator[TestClient, None, None]:
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_db_engine)

    def _override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    email_service.clear_outbox()
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def register_user(
    client: TestClient,
    *,
    email: str = "maria@example.com",
    password: str = "Memories2026!",
    display_name: str = "Maria Santos",
) -> dict:
    resp = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": display_name},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
