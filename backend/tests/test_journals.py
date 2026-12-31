import io

from fastapi.testclient import TestClient
from PIL import Image

from tests.conftest import auth_headers, register_user


def _make_png() -> bytes:
    img = Image.new("RGB", (200, 200), color=(110, 90, 70))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_journal_prompts_sanitization_draft_media_and_trash(client: TestClient) -> None:
    alice = register_user(client, email="alice_j@example.com", display_name="Alice")
    bob = register_user(client, email="bob_j@example.com", display_name="Bob")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    prompts = client.get("/api/v1/journals/prompts", headers=ha).json()
    assert len(prompts) == 7
    assert "What made you happy today?" in prompts

    # Upload media for Alice and Bob.
    alice_media = client.post(
        "/api/v1/media/upload",
        files={"file": ("a.png", _make_png(), "image/png")},
        headers=ha,
    ).json()
    bob_media = client.post(
        "/api/v1/media/upload",
        files={"file": ("b.png", _make_png(), "image/png")},
        headers=hb,
    ).json()

    # Create draft with XSS attempt + attempt to attach Bob's unowned media.
    draft_resp = client.post(
        "/api/v1/journals",
        json={
            "title": "Quiet Sunday",
            "content_html": "<p><strong>Grateful</strong> today.</p><script>alert(1)</script><p onclick='bad()'>Walk in the park</p>",
            "entry_date": "2026-12-30",
            "mood": "Grateful",
            "tags": ["sunday", "gratitude"],
            "is_draft": True,
            "media_ids": [alice_media["id"], bob_media["id"]],
        },
        headers=ha,
    )
    assert draft_resp.status_code == 201, draft_resp.text
    entry = draft_resp.json()
    assert "<script>" not in entry["content_html"]
    assert "alert(1)" not in entry["content_html"]
    assert "onclick" not in entry["content_html"]
    assert "<strong>Grateful</strong>" in entry["content_html"]
    assert "Grateful today." in entry["content_text"]
    assert entry["is_draft"] is True
    # Only Alice's own media should be attached.
    assert [m["id"] for m in entry["media"]] == [alice_media["id"]]

    # Publish via PATCH (autosave -> publish).
    pub = client.patch(
        f"/api/v1/journals/{entry['id']}",
        json={"is_draft": False, "is_favorite": True},
        headers=ha,
    )
    assert pub.status_code == 200
    assert pub.json()["is_draft"] is False
    assert pub.json()["is_favorite"] is True

    # Filter by mood, tag, favorite.
    listed = client.get("/api/v1/journals?mood=Grateful&tag=sunday&favorite=true", headers=ha).json()
    assert listed["total"] == 1
    assert listed["moods_summary"]["Grateful"] == 1

    # Bob cannot read, edit, or delete Alice's journal.
    assert client.get(f"/api/v1/journals/{entry['id']}", headers=hb).status_code == 404
    assert client.patch(f"/api/v1/journals/{entry['id']}", json={"title": "hacked"}, headers=hb).status_code == 404
    assert client.delete(f"/api/v1/journals/{entry['id']}", headers=hb).status_code == 404

    # Trash -> restore -> trash -> permanently delete.
    assert client.delete(f"/api/v1/journals/{entry['id']}", headers=ha).status_code == 200
    trash = client.get("/api/v1/trash", headers=ha).json()
    assert any(t["item_type"] == "journal" and t["id"] == entry["id"] for t in trash["items"])

    client.post(
        "/api/v1/trash/restore",
        json={"items": [{"item_type": "journal", "id": entry["id"]}]},
        headers=ha,
    )
    assert client.get(f"/api/v1/journals/{entry['id']}", headers=ha).status_code == 200

    client.delete(f"/api/v1/journals/{entry['id']}", headers=ha)
    client.post(
        "/api/v1/trash/permanent-delete",
        json={"items": [{"item_type": "journal", "id": entry["id"]}]},
        headers=ha,
    )
    assert client.get("/api/v1/trash", headers=ha).json()["total"] == 0
