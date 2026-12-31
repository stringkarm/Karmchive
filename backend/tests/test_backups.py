import hashlib
import io
import json
import zipfile
from datetime import date, timedelta

from fastapi.testclient import TestClient
from PIL import Image

from tests.conftest import auth_headers, register_user


def _make_png_bytes(color: tuple[int, int, int] = (120, 88, 66)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (48, 48), color=color).save(buf, format="PNG")
    return buf.getvalue()


def test_backup_full_archive_security_signed_download_and_isolation(client: TestClient) -> None:
    alice = register_user(client, email="alice_bk@example.com", display_name="Alice Backup")
    bob = register_user(client, email="bob_bk@example.com", display_name="Bob Other")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    # Create album, photo, journal, calendar event, place, person, locked & unlocked letters, document
    album = client.post(
        "/api/v1/albums",
        json={"title": "Baguio Weekend", "category": "Travel", "event_date": "2026-02-14"},
        headers=ha,
    ).json()

    raw_png = _make_png_bytes()
    photo = client.post(
        "/api/v1/media/upload",
        files={"file": ("pines.png", raw_png, "image/png")},
        data={"caption": "Morning fog", "album_id": album["id"], "taken_at": "2026-02-14T07:00:00Z"},
        headers=ha,
    )
    assert photo.status_code == 201, photo.text

    journal = client.post(
        "/api/v1/journals",
        json={
            "title": "Cold Coffee Morning",
            "content_html": "<p>Fog rolling over the pine trees.</p>",
            "entry_date": "2026-02-14",
            "mood": "peaceful",
            "tags": ["baguio", "coffee"],
        },
        headers=ha,
    )
    assert journal.status_code == 201, journal.text

    ev = client.post(
        "/api/v1/calendar/events",
        json={
            "title": "Anniversary Dinner",
            "event_type": "anniversary",
            "event_date": "2026-02-14",
            "is_recurring_yearly": True,
            "location_label": "Session Road",
        },
        headers=ha,
    )
    assert ev.status_code == 201, ev.text

    place = client.post(
        "/api/v1/places",
        json={"name": "Burnham Park", "address_label": "Baguio City", "has_visited": True, "visited_date": "2026-02-14"},
        headers=ha,
    )
    assert place.status_code == 201, place.text

    person = client.post(
        "/api/v1/people",
        json={"name": "Lola Elena", "relationship_label": "Grandmother", "birthday": "1950-06-05"},
        headers=ha,
    )
    assert person.status_code == 201, person.text

    # Future locked letter (must be REDACTED in export) & past unlocked letter (must be INCLUDED)
    future_date = (date.today() + timedelta(days=365)).isoformat()
    past_date = (date.today() - timedelta(days=10)).isoformat()
    client.post(
        "/api/v1/letters",
        json={
            "title": "Sealed 2027 Letter",
            "body_html": "<p>LOCKED_FUTURE_LETTER_SECRET_CONTENT</p>",
            "unlock_date": future_date,
        },
        headers=ha,
    )
    client.post(
        "/api/v1/letters",
        json={
            "title": "Already Opened Letter",
            "body_html": "<p>UNLOCKED_LETTER_VISIBLE_TEXT</p>",
            "unlock_date": past_date,
        },
        headers=ha,
    )

    doc_content = b"Official birth certificate placeholder bytes"
    doc = client.post(
        "/api/v1/documents/upload",
        files={"file": ("certificate.txt", doc_content, "text/plain")},
        data={"title": "Certificate Copy", "category": "Certificates", "is_sensitive": "true"},
        headers=ha,
    )
    assert doc.status_code == 201, doc.text

    # Private Vault initialized with opaque ciphertext (excluded by default!)
    client.post(
        "/api/v1/vault/init",
        json={
            "kdf_algorithm": "PBKDF2-SHA256",
            "kdf_iterations": 600000,
            "kdf_salt_b64": "c2FsdDEyMzQ1Njc4OTA=",
            "wrapped_key_passphrase_b64": "d3JhcHBlZF9rZXlfcGFzc3BocmFzZV9ibG9iXzEyMw==",
            "wrapped_key_passphrase_iv_b64": "aXYxMjM0NTY3ODkwMTI=",
            "recovery_salt_b64": "cmVjc2FsdDEyMzQ1Njc=",
            "wrapped_key_recovery_b64": "d3JhcHBlZF9rZXlfcmVjb3ZlcnlfYmxvYl8xMjM=",
            "wrapped_key_recovery_iv_b64": "cmVjaXYxMjM0NTY3ODkw",
            "key_verifier_ciphertext_b64": "dmVyaWZpZXJfY2lwaGVydGV4dF9ibG9iXzEyMzQ1",
            "key_verifier_iv_b64": "dmVyaXYxMjM0NTY3ODkw",
            "auto_lock_minutes": 5,
            "crypto_version": 1,
        },
        headers=ha,
    )
    client.post(
        "/api/v1/vault/items",
        json={
            "category": "login",
            "ciphertext_b64": "VkFVTFRfT1BBUVVFX0NJUEhFUlRFWFRfOTk5",
            "iv_b64": "aXYxMjM0NTY3ODkwMTI=",
        },
        headers=ha,
    )

    # Overview & reconcile storage
    ov = client.get("/api/v1/backups/overview", headers=ha)
    assert ov.status_code == 200
    ov_data = ov.json()
    assert ov_data["counts"]["photos"] == 1
    assert ov_data["counts"]["journals"] == 1
    assert ov_data["counts"]["documents"] == 1
    assert ov_data["storage"]["photos_bytes"] == len(raw_png)
    # Sensitive documents are stored Fernet-encrypted, so persisted byte count matches ciphertext size.
    assert ov_data["storage"]["documents_bytes"] == doc.json()["file_size_bytes"]
    assert ov_data["storage"]["documents_bytes"] >= len(doc_content)

    rec = client.post("/api/v1/backups/reconcile-storage", headers=ha)
    assert rec.status_code == 200
    assert rec.json()["storage"]["used_bytes"] > 0

    # Trigger full archive export (default: vault excluded)
    create_resp = client.post(
        "/api/v1/backups",
        json={"export_type": "full_archive", "include_media": True, "include_documents": True},
        headers=ha,
    )
    assert create_resp.status_code == 202, create_resp.text
    job_id = create_resp.json()["id"]

    # TestClient executes FastAPI BackgroundTasks synchronously before returning
    job = client.get(f"/api/v1/backups/{job_id}", headers=ha).json()
    assert job["status"] == "completed", job
    assert job["sha256_checksum"]
    assert job["download_url"]

    # Signed URL download works without Bearer header
    dl = client.get(job["download_url"])
    assert dl.status_code == 200
    assert dl.headers["x-content-sha256"] == job["sha256_checksum"]
    assert hashlib.sha256(dl.content).hexdigest() == job["sha256_checksum"]

    # Tampered signature rejected
    bad_url = job["download_url"][:-4] + "0000"
    assert client.get(bad_url).status_code == 403

    # Strict User B isolation
    assert client.get("/api/v1/backups", headers=hb).json() == []
    assert client.get(f"/api/v1/backups/{job_id}", headers=hb).status_code == 404
    assert client.get(f"/api/v1/backups/{job_id}/download", headers=hb).status_code == 404
    assert client.delete(f"/api/v1/backups/{job_id}", headers=hb).status_code == 404

    # Inspect exported ZIP contents carefully
    with zipfile.ZipFile(io.BytesIO(dl.content), "r") as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names
        assert "RESTORE_INSTRUCTIONS.txt" in names
        assert "journals/journals.json" in names
        assert "calendar/events.ics" in names
        assert "calendar/events.json" in names
        assert "metadata/archive_metadata.json" in names
        assert "media/originals/pines.png" in names
        assert "documents/files/Certificates/certificate.txt" in names
        assert "vault/vault_encrypted_backup.json" not in names

        # Untouched original photo bytes preserved
        assert zf.read("media/originals/pines.png") == raw_png
        # Document decrypted for authorized owner export
        assert zf.read("documents/files/Certificates/certificate.txt") == doc_content

        # RFC 5545 calendar export checks
        ics = zf.read("calendar/events.ics").decode("utf-8")
        assert "BEGIN:VCALENDAR" in ics
        assert "SUMMARY:Anniversary Dinner" in ics
        assert "RRULE:FREQ=YEARLY" in ics

        # Locked future letter redacted; unlocked letter included; zero auth secrets
        meta_raw = zf.read("metadata/archive_metadata.json").decode("utf-8")
        assert "LOCKED_FUTURE_LETTER_SECRET_CONTENT" not in meta_raw
        assert "UNLOCKED_LETTER_VISIBLE_TEXT" in meta_raw
        assert "password_hash" not in meta_raw
        assert "totp_secret" not in meta_raw
        assert "VkFVTFRfT1BBUVVFX0NJUEhFUlRFWFRfOTk5" not in meta_raw

    # Export with explicit vault ciphertext opt-in
    v_resp = client.post(
        "/api/v1/backups",
        json={"export_type": "full_archive", "include_vault_ciphertext": True},
        headers=ha,
    )
    assert v_resp.status_code == 202
    v_job = client.get(f"/api/v1/backups/{v_resp.json()['id']}", headers=ha).json()
    assert v_job["status"] == "completed"
    v_dl = client.get(v_job["download_url"])
    with zipfile.ZipFile(io.BytesIO(v_dl.content), "r") as zf:
        v_json = json.loads(zf.read("vault/vault_encrypted_backup.json").decode("utf-8"))
        assert v_json["config"]["kdf_iterations"] == 600000
        assert v_json["items"][0]["ciphertext_b64"] == "VkFVTFRfT1BBUVVFX0NJUEhFUlRFWFRfOTk5"

    # Targeted exports: album, journals, calendar, documents, metadata
    for exp_type, extra in [
        ("album", {"album_id": album["id"]}),
        ("journals", {}),
        ("calendar", {}),
        ("documents", {}),
        ("metadata", {"include_media": False, "include_documents": False}),
    ]:
        r = client.post("/api/v1/backups", json={"export_type": exp_type, **extra}, headers=ha)
        assert r.status_code == 202, r.text
        j = client.get(f"/api/v1/backups/{r.json()['id']}", headers=ha).json()
        assert j["status"] == "completed", j

    # Missing album_id rejected cleanly
    assert client.post("/api/v1/backups", json={"export_type": "album"}, headers=ha).status_code == 422

    # Inspect & Restore workflow on a fresh user (Bob)
    insp = client.post(
        "/api/v1/backups/inspect",
        files={"file": ("backup.zip", dl.content, "application/zip")},
        headers=hb,
    )
    assert insp.status_code == 200, insp.text
    insp_data = insp.json()
    assert insp_data["valid"] is True
    assert insp_data["restorable_counts"]["journals"] == 1
    assert insp_data["restorable_counts"]["events"] == 1
    assert insp_data["restorable_counts"]["places"] == 1
    assert insp_data["restorable_counts"]["people"] == 1

    rest1 = client.post(
        "/api/v1/backups/restore",
        files={"file": ("backup.zip", dl.content, "application/zip")},
        headers=hb,
    )
    assert rest1.status_code == 200, rest1.text
    r1 = rest1.json()
    assert r1["restored_journals"] == 1
    assert r1["restored_events"] == 1
    assert r1["restored_places"] == 1
    assert r1["restored_people"] == 1
    assert r1["skipped_duplicates"] == 0

    # Re-running restore skips duplicates idempotently
    rest2 = client.post(
        "/api/v1/backups/restore",
        files={"file": ("backup.zip", dl.content, "application/zip")},
        headers=hb,
    )
    assert rest2.status_code == 200
    r2 = rest2.json()
    assert r2["restored_journals"] == 0
    assert r2["restored_events"] == 0
    assert r2["restored_places"] == 0
    assert r2["restored_people"] == 0
    assert r2["skipped_duplicates"] == 4

    # Delete backup job removes record and returns 404 thereafter
    assert client.delete(f"/api/v1/backups/{job_id}", headers=ha).status_code == 200
    assert client.get(f"/api/v1/backups/{job_id}", headers=ha).status_code == 404
    assert client.get("/api/v1/media", headers=ha).json()["total"] == 1
