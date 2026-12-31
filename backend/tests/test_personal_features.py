import io
import uuid
from datetime import date, timedelta

from fastapi.testclient import TestClient
from PIL import Image

from app.core.storage import get_storage_provider
from app.models.personal import DocumentItem
from tests.conftest import auth_headers, register_user


def _make_png() -> bytes:
    img = Image.new("RGB", (200, 200), color=(100, 120, 90))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_people_places_letters_and_encrypted_documents(client: TestClient, db_session) -> None:
    alice = register_user(client, email="alice_d@example.com", display_name="Alice")
    bob = register_user(client, email="bob_d@example.com", display_name="Bob")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    media = client.post(
        "/api/v1/media/upload",
        files={"file": ("shared.png", _make_png(), "image/png")},
        data={"caption": "Beach day"},
        headers=ha,
    ).json()
    album = client.post("/api/v1/albums", json={"title": "Island Trip", "category": "Travel"}, headers=ha).json()

    # --- PEOPLE ---
    person = client.post(
        "/api/v1/people",
        json={"name": "Elena Cruz", "relationship_label": "Friend", "birthday": "1997-08-19", "notes": "Loves matcha"},
        headers=ha,
    ).json()
    pid = person["id"]
    av = client.post(
        f"/api/v1/people/{pid}/avatar",
        files={"file": ("elena.png", _make_png(), "image/png")},
        headers=ha,
    )
    assert av.status_code == 200 and av.json()["has_avatar"] is True
    assert client.get(av.json()["avatar_url"]).status_code == 200

    client.post(f"/api/v1/people/{pid}/media", json={"ids": [media["id"]]}, headers=ha)
    client.post(f"/api/v1/people/{pid}/albums", json={"ids": [album["id"]]}, headers=ha)
    pdetail = client.get(f"/api/v1/people/{pid}", headers=ha).json()
    assert len(pdetail["media"]) == 1 and len(pdetail["albums"]) == 1
    assert client.get(f"/api/v1/people/{pid}", headers=hb).status_code == 404

    # --- PLACES ---
    saved_place = client.post(
        "/api/v1/places",
        json={"name": "Kyoto Arashiyama", "latitude": 35.0094, "longitude": 135.6668, "travel_collection": "Dream Trips"},
        headers=ha,
    ).json()
    # Never assumed visited unless explicitly marked!
    assert saved_place["has_visited"] is False
    visited_place = client.patch(
        f"/api/v1/places/{saved_place['id']}",
        json={"has_visited": True, "visited_date": "2026-04-10"},
        headers=ha,
    ).json()
    assert visited_place["has_visited"] is True
    client.post(f"/api/v1/places/{saved_place['id']}/media", json={"ids": [media["id"]]}, headers=ha)
    assert client.get(f"/api/v1/places/{saved_place['id']}", headers=hb).status_code == 404

    # --- LETTERS TO FUTURE ME ---
    future_date = (date.today() + timedelta(days=30)).isoformat()
    past_date = (date.today() - timedelta(days=1)).isoformat()

    locked_letter = client.post(
        "/api/v1/letters",
        json={
            "title": "Open Next Month",
            "body_html": "<p>Secret future thought!</p><script>bad()</script>",
            "unlock_date": future_date,
            "media_ids": [media["id"]],
        },
        headers=ha,
    ).json()
    assert locked_letter["is_locked"] is True
    assert locked_letter["body_html"] is None
    assert locked_letter["body_text"] is None
    assert locked_letter["media"] == []

    # Reading a locked letter still redacts body & attachments!
    read_locked = client.get(f"/api/v1/letters/{locked_letter['id']}", headers=ha).json()
    assert read_locked["is_locked"] is True
    assert read_locked["body_html"] is None
    assert read_locked["opened_at"] is None

    unlocked_letter = client.post(
        "/api/v1/letters",
        json={
            "title": "Open Today",
            "body_html": "<p>Hello present me!</p><script>xss()</script>",
            "unlock_date": past_date,
            "media_ids": [media["id"]],
        },
        headers=ha,
    ).json()
    read_unlocked = client.get(f"/api/v1/letters/{unlocked_letter['id']}", headers=ha).json()
    assert read_unlocked["is_locked"] is False
    assert "Hello present me!" in read_unlocked["body_html"]
    assert "<script>" not in read_unlocked["body_html"]
    assert read_unlocked["opened_at"] is not None
    assert len(read_unlocked["media"]) == 1
    assert client.get(f"/api/v1/letters/{unlocked_letter['id']}", headers=hb).status_code == 404

    # --- ENCRYPTED DOCUMENTS ---
    plaintext = b"TOP-SECRET-PASSPORT-NUMBER-P99887766"
    doc = client.post(
        "/api/v1/documents/upload",
        files={"file": ("passport_note.txt", plaintext, "text/plain")},
        data={"title": "Passport Note", "category": "Identification", "is_sensitive": "true"},
        headers=ha,
    ).json()
    assert doc["is_encrypted"] is True

    # Confirm raw bytes in storage are ENCRYPTED (do not contain plaintext).
    doc_row = db_session.query(DocumentItem).filter(DocumentItem.id == uuid.UUID(doc["id"])).first()
    if doc_row is not None:
        raw_stored, _ = get_storage_provider().get_object("originals", doc_row.storage_key)
        assert plaintext not in raw_stored

    # Authorized download transparently decrypts exact plaintext bytes.
    dl = client.get(doc["download_url"])
    assert dl.status_code == 200 and dl.content == plaintext
    # Tampered signature rejected.
    assert client.get(doc["download_url"][:-4] + "ffff").status_code == 401
    assert client.get(f"/api/v1/documents/{doc['id']}", headers=hb).status_code == 404

    # Global search finds person, place, and document (and isolates Bob).
    assert len(client.get("/api/v1/search?q=elena&category=person", headers=ha).json()["people"]) == 1
    assert len(client.get("/api/v1/search?q=kyoto&category=place", headers=ha).json()["places"]) == 1
    assert len(client.get("/api/v1/search?q=passport&category=document", headers=ha).json()["documents"]) == 1
    assert client.get("/api/v1/search?q=passport", headers=hb).json()["total"] == 0

    # Dashboard reflects real Phase D counts & recent_places.
    dash = client.get("/api/v1/dashboard", headers=ha).json()
    assert dash["stats"]["people_count"] == 1
    assert dash["stats"]["saved_places_count"] == 1
    assert dash["stats"]["documents_count"] == 1
    assert len(dash["recent_places"]) == 1

    # Document Trash -> restore -> permanent delete.
    client.delete(f"/api/v1/documents/{doc['id']}", headers=ha)
    assert client.get("/api/v1/trash", headers=ha).json()["total"] == 1
    client.post("/api/v1/trash/restore", json={"items": [{"item_type": "document", "id": doc["id"]}]}, headers=ha)
    assert client.get("/api/v1/documents", headers=ha).json()["total"] == 1
    client.delete(f"/api/v1/documents/{doc['id']}", headers=ha)
    client.post("/api/v1/trash/permanent-delete", json={"items": [{"item_type": "document", "id": doc["id"]}]}, headers=ha)
    assert client.get("/api/v1/trash", headers=ha).json()["total"] == 0
