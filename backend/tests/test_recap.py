import io

from fastapi.testclient import TestClient
from PIL import Image

from tests.conftest import auth_headers, register_user


def _make_png_bytes(color: tuple[int, int, int] = (122, 92, 72)) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", (64, 64), color=color)
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_recap_empty_archive_is_honest(client: TestClient) -> None:
    user = register_user(client, email="empty_recap@example.com", display_name="Empty Archive")
    headers = auth_headers(user["access_token"])

    resp = client.post(
        "/api/v1/recaps/generate",
        json={"period_type": "yearly", "year": 2026},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    assert data["title"] == "2026 Year in Review"
    assert data["start_date"] == "2026-01-01"
    assert data["end_date"] == "2026-12-31"
    payload = data["payload"]
    assert payload["has_data"] is False
    assert payload["stats"]["total_memories"] == 0
    assert payload["stats"]["total_photos"] == 0
    assert payload["stats"]["total_videos"] == 0
    assert payload["stats"]["total_journals"] == 0
    assert payload["stats"]["total_journal_words"] == 0
    assert payload["stats"]["total_events"] == 0
    assert payload["stats"]["total_places_visited"] == 0
    assert payload["highlights"]["most_active_month_key"] is None
    assert payload["highlights"]["most_active_day"] is None
    assert payload["top_tags"] == []
    assert payload["collage_media"] == []
    assert payload["visited_places"] == []
    assert payload["milestones"] == []


def test_recap_accuracy_regenerate_share_and_isolation(client: TestClient) -> None:
    alice = register_user(client, email="alice_recap@example.com", display_name="Alice Reyes")
    bob = register_user(client, email="bob_recap@example.com", display_name="Bob Cruz")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    # Initialize Alice's Private Vault and add an encrypted secret (must NEVER leak into recap)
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
            "ciphertext_b64": "c3VwZXJfc2VjcmV0X3ZhdWx0X2Jsb2JfOTk5",
            "iv_b64": "aXYxMjM0NTY3ODkwMTI=",
        },
        headers=ha,
    )

    # Create Alice's album
    album_resp = client.post(
        "/api/v1/albums",
        json={
            "title": "Palawan Trip",
            "category": "Travel",
            "event_date": "2026-05-10",
            "tags": ["travel", "ocean"],
            "is_favorite": True,
        },
        headers=ha,
    )
    assert album_resp.status_code == 201, album_resp.text
    album_id = album_resp.json()["id"]

    # Upload 2 photos in May 2026 (one favorite, linked to album)
    p1 = client.post(
        "/api/v1/media/upload",
        files={"file": ("sunset.png", _make_png_bytes(), "image/png")},
        data={
            "caption": "El Nido sunset",
            "tags": "travel,sunset",
            "taken_at": "2026-05-10T09:00:00Z",
            "location_label": "El Nido",
            "album_id": album_id,
            "is_favorite": "true",
        },
        headers=ha,
    )
    assert p1.status_code == 201, p1.text

    p2 = client.post(
        "/api/v1/media/upload",
        files={"file": ("lagoon.png", _make_png_bytes((60, 120, 140)), "image/png")},
        data={
            "caption": "Big Lagoon",
            "tags": "travel,ocean",
            "taken_at": "2026-05-10T12:00:00Z",
        },
        headers=ha,
    )
    assert p2.status_code == 201, p2.text

    # Add a journal entry (non-draft) with private body that must NOT leak into shared recap
    j1 = client.post(
        "/api/v1/journals",
        json={
            "title": "Evening Reflections",
            "content_html": "<p>SUPER_PRIVATE_DIARY_SECRET_TEXT grateful for peace today</p>",
            "entry_date": "2026-05-11",
            "mood": "grateful",
            "tags": ["travel", "reflection"],
            "is_private": True,
            "is_favorite": True,
            "is_draft": False,
        },
        headers=ha,
    )
    assert j1.status_code == 201, j1.text

    # Add a draft journal (must NOT count in recap)
    jd = client.post(
        "/api/v1/journals",
        json={
            "title": "Unfinished draft",
            "content_html": "<p>Draft text</p>",
            "entry_date": "2026-05-12",
            "is_draft": True,
        },
        headers=ha,
    )
    assert jd.status_code == 201, jd.text

    # Add milestone event in May 2026
    ev1 = client.post(
        "/api/v1/calendar/events",
        json={
            "title": "First Solo Trip",
            "event_type": "milestone",
            "event_date": "2026-05-10",
            "location_label": "Palawan",
            "is_favorite": True,
        },
        headers=ha,
    )
    assert ev1.status_code == 201, ev1.text

    # Add one visited place and one unvisited wishlist place (only visited counts as visited!)
    pl_vis = client.post(
        "/api/v1/places",
        json={
            "name": "Nacpan Beach",
            "has_visited": True,
            "visited_date": "2026-05-10",
            "tags": ["travel"],
        },
        headers=ha,
    )
    assert pl_vis.status_code == 201, pl_vis.text
    pl_wish = client.post(
        "/api/v1/places",
        json={
            "name": "Kyoto Wishlist",
            "has_visited": False,
        },
        headers=ha,
    )
    assert pl_wish.status_code == 201, pl_wish.text

    # Generate yearly recap for 2026
    gen_resp = client.post(
        "/api/v1/recaps/generate",
        json={"period_type": "yearly", "year": 2026},
        headers=ha,
    )
    assert gen_resp.status_code == 201, gen_resp.text
    recap = gen_resp.json()
    recap_id = recap["id"]
    p = recap["payload"]
    assert p["has_data"] is True
    assert p["stats"]["total_photos"] == 2
    assert p["stats"]["total_videos"] == 0
    assert p["stats"]["total_journals"] == 1  # draft excluded
    assert p["stats"]["total_events"] == 1
    assert p["stats"]["total_milestones"] == 1
    assert p["stats"]["total_albums"] == 1
    assert p["stats"]["total_places_visited"] == 1
    assert p["stats"]["total_memories"] == 4
    assert p["highlights"]["most_active_month_key"] == "2026-05"
    assert p["highlights"]["most_active_month_count"] == 4
    assert p["highlights"]["most_active_day"] == "2026-05-10"
    assert p["highlights"]["most_active_day_count"] == 3  # 2 photos + 1 milestone
    assert len(p["collage_media"]) == 2
    assert p["collage_media"][0]["thumbnail_url"] is not None
    assert p["top_tags"][0]["tag"].lower() == "travel"
    assert p["top_moods"][0]["tag"] == "Grateful"
    assert [x["name"] for x in p["visited_places"]] == ["Nacpan Beach"]

    # Ensure neither Vault ciphertext nor raw private journal text appears anywhere
    raw_json = str(recap)
    assert "c3VwZXJfc2VjcmV0X3ZhdWx0X2Jsb2JfOTk5" not in raw_json
    assert "SUPER_PRIVATE_DIARY_SECRET_TEXT" not in raw_json

    # Monthly recap for May 2026 matches
    mo_resp = client.post(
        "/api/v1/recaps/generate",
        json={"period_type": "monthly", "year": 2026, "month": 5},
        headers=ha,
    )
    assert mo_resp.status_code == 201
    assert mo_resp.json()["payload"]["stats"]["total_memories"] == 4

    # Custom range validation & generation
    bad_custom = client.post(
        "/api/v1/recaps/generate",
        json={"period_type": "custom", "start_date": "2026-06-01", "end_date": "2026-05-01"},
        headers=ha,
    )
    assert bad_custom.status_code == 422

    # Regenerate after adding a new event in June 2026
    client.post(
        "/api/v1/calendar/events",
        json={"title": "June Celebration", "event_type": "special_occasion", "event_date": "2026-06-15"},
        headers=ha,
    )
    regen = client.post(f"/api/v1/recaps/{recap_id}/regenerate", headers=ha)
    assert regen.status_code == 200
    assert regen.json()["payload"]["stats"]["total_events"] == 2
    assert regen.json()["payload"]["stats"]["total_memories"] == 5

    # Strict user isolation: Bob cannot view, regenerate, share, or delete Alice's recap
    assert client.get("/api/v1/recaps", headers=hb).json() == []
    assert client.get(f"/api/v1/recaps/{recap_id}", headers=hb).status_code == 404
    assert client.post(f"/api/v1/recaps/{recap_id}/regenerate", headers=hb).status_code == 404
    assert client.post(f"/api/v1/recaps/{recap_id}/share", json={"expires_in_days": 7}, headers=hb).status_code == 404
    assert client.delete(f"/api/v1/recaps/{recap_id}", headers=hb).status_code == 404

    # Enable expiring share link
    share_resp = client.post(
        f"/api/v1/recaps/{recap_id}/share",
        json={"expires_in_days": 7},
        headers=ha,
    )
    assert share_resp.status_code == 200
    token = share_resp.json()["share_token"]
    assert token

    # Public fetch succeeds WITHOUT email, journal body, vault data, or private signed media URLs
    pub = client.get(f"/api/v1/recaps/shared/{token}")
    assert pub.status_code == 200
    pub_data = pub.json()
    assert pub_data["owner_display_name"] == "Alice Reyes"
    assert "alice_recap@example.com" not in str(pub_data)
    assert "SUPER_PRIVATE_DIARY_SECRET_TEXT" not in str(pub_data)
    assert "c3VwZXJfc2VjcmV0X3ZhdWx0X2Jsb2JfOTk5" not in str(pub_data)
    assert pub_data["payload"]["collage_media"] == []
    assert all(b["sample_thumbnail_url"] is None for b in pub_data["payload"]["monthly_breakdown"])
    assert all(a["cover_url"] is None for a in pub_data["payload"]["favorite_albums"])
    assert pub_data["payload"]["stats"]["total_memories"] == 5

    # Revoke share link -> 404
    rev = client.delete(f"/api/v1/recaps/{recap_id}/share", headers=ha)
    assert rev.status_code == 200
    assert rev.json()["is_shared"] is False
    assert client.get(f"/api/v1/recaps/shared/{token}").status_code == 404

    # Delete recap does not delete underlying photos
    assert client.delete(f"/api/v1/recaps/{recap_id}", headers=ha).status_code == 200
    assert client.get("/api/v1/media", headers=ha).json()["total"] == 2
