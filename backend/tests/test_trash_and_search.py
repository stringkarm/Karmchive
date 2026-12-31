import io

from fastapi.testclient import TestClient
from PIL import Image

from tests.conftest import auth_headers, register_user


def _make_png() -> bytes:
    img = Image.new("RGB", (200, 200), color=(90, 110, 95))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_trash_restore_permanent_delete_and_storage_reclaim(client: TestClient) -> None:
    reg = register_user(client)
    headers = auth_headers(reg["access_token"])

    m = client.post(
        "/api/v1/media/upload",
        files={"file": ("keep.png", _make_png(), "image/png")},
        data={"caption": "Keep me"},
        headers=headers,
    ).json()
    alb = client.post("/api/v1/albums", json={"title": "My Album"}, headers=headers).json()
    client.post(f"/api/v1/albums/{alb['id']}/media", json={"media_ids": [m["id"]]}, headers=headers)

    used_before = client.get("/api/v1/users/me", headers=headers).json()["storage"]["used_bytes"]
    assert used_before > 0

    # Trash both album and media.
    client.delete(f"/api/v1/albums/{alb['id']}", headers=headers)
    client.delete(f"/api/v1/media/{m['id']}", headers=headers)

    trash = client.get("/api/v1/trash", headers=headers).json()
    assert trash["total"] == 2

    # Restore media & album.
    client.post(
        "/api/v1/trash/restore",
        json={"items": [{"item_type": "photo", "id": m["id"]}, {"item_type": "album", "id": alb["id"]}]},
        headers=headers,
    )
    assert client.get("/api/v1/trash", headers=headers).json()["total"] == 0
    assert client.get(f"/api/v1/media/{m['id']}", headers=headers).status_code == 200

    # Permanently deleting an album MUST NOT delete the media inside it.
    client.delete(f"/api/v1/albums/{alb['id']}", headers=headers)
    client.post(
        "/api/v1/trash/permanent-delete",
        json={"items": [{"item_type": "album", "id": alb["id"]}]},
        headers=headers,
    )
    assert client.get(f"/api/v1/media/{m['id']}", headers=headers).status_code == 200

    # Trash & empty media permanently reclaims storage bytes.
    client.delete(f"/api/v1/media/{m['id']}", headers=headers)
    client.post("/api/v1/trash/empty", headers=headers)
    assert client.get("/api/v1/users/me", headers=headers).json()["storage"]["used_bytes"] == 0


def test_global_search_and_strict_user_isolation(client: TestClient) -> None:
    alice = register_user(client, email="alice_b@example.com", display_name="Alice")
    bob = register_user(client, email="bob_b@example.com", display_name="Bob")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    m = client.post(
        "/api/v1/media/upload",
        files={"file": ("boracay.png", _make_png(), "image/png")},
        data={"caption": "White Beach Sunset", "tags": "summer, beach", "location_label": "Aklan"},
        headers=ha,
    ).json()
    alb = client.post(
        "/api/v1/albums",
        json={"title": "Summer Escape", "category": "Travel", "tags": ["summer"]},
        headers=ha,
    ).json()

    # Alice finds both photo and album via global search.
    res_a = client.get("/api/v1/search?q=summer", headers=ha).json()
    assert res_a["total"] == 2
    assert len(res_a["media"]) == 1
    assert len(res_a["albums"]) == 1

    # Bob sees ZERO of Alice's data anywhere.
    assert client.get("/api/v1/search?q=summer", headers=hb).json()["total"] == 0
    assert client.get(f"/api/v1/media/{m['id']}", headers=hb).status_code == 404
    assert client.get(f"/api/v1/media/{m['id']}/file/original", headers=hb).status_code == 404
    assert client.patch(f"/api/v1/media/{m['id']}", json={"caption": "hacked"}, headers=hb).status_code == 404
    assert client.delete(f"/api/v1/media/{m['id']}", headers=hb).status_code == 404
    assert client.get(f"/api/v1/albums/{alb['id']}", headers=hb).status_code == 404
    assert client.patch(f"/api/v1/albums/{alb['id']}", json={"title": "hacked"}, headers=hb).status_code == 404
    assert client.delete(f"/api/v1/albums/{alb['id']}", headers=hb).status_code == 404
    assert client.get("/api/v1/trash", headers=hb).json()["total"] == 0
