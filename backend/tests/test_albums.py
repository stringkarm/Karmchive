import io

from fastapi.testclient import TestClient
from PIL import Image

from tests.conftest import auth_headers, register_user


def _make_png(color: tuple[int, int, int]) -> bytes:
    img = Image.new("RGB", (240, 180), color=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_albums_lifecycle_reorder_cover_and_delete_preserves_media(client: TestClient) -> None:
    reg = register_user(client)
    headers = auth_headers(reg["access_token"])

    # Default categories available.
    cats = client.get("/api/v1/albums/categories", headers=headers).json()
    assert "Family" in cats and "Travel" in cats

    # Create album with custom category.
    album = client.post(
        "/api/v1/albums",
        json={
            "title": "Baguio Weekend",
            "category": "Road Trips",
            "description": "Cool pines and warm coffee.",
            "event_date": "2026-11-12",
            "location_label": "Baguio City",
            "tags": ["travel", "coffee"],
        },
        headers=headers,
    )
    assert album.status_code == 201
    album_id = album.json()["id"]

    # Custom category now appears in categories list.
    assert "Road Trips" in client.get("/api/v1/albums/categories", headers=headers).json()

    # Upload 1 photo directly into album, and 1 separately then attach.
    m1 = client.post(
        "/api/v1/media/upload",
        files={"file": ("one.png", _make_png((80, 90, 100)), "image/png")},
        data={"album_id": album_id},
        headers=headers,
    ).json()
    m2 = client.post(
        "/api/v1/media/upload",
        files={"file": ("two.png", _make_png((120, 90, 60)), "image/png")},
        headers=headers,
    ).json()

    add_resp = client.post(
        f"/api/v1/albums/{album_id}/media",
        json={"media_ids": [m2["id"]]},
        headers=headers,
    )
    assert add_resp.status_code == 200
    assert add_resp.json()["media_count"] == 2
    assert add_resp.json()["cover_url"] is not None

    # Reorder media inside album.
    reordered = client.patch(
        f"/api/v1/albums/{album_id}/reorder",
        json={"media_ids": [m2["id"], m1["id"]]},
        headers=headers,
    )
    assert reordered.status_code == 200
    assert [m["id"] for m in reordered.json()["media"]] == [m2["id"], m1["id"]]

    # Set explicit cover.
    upd = client.patch(
        f"/api/v1/albums/{album_id}",
        json={"cover_media_id": m2["id"], "is_favorite": True},
        headers=headers,
    )
    assert upd.status_code == 200
    assert upd.json()["cover_media_id"] == m2["id"]
    assert upd.json()["is_favorite"] is True

    # Remove m1 from album — original stays safe in archive.
    rem = client.delete(f"/api/v1/albums/{album_id}/media/{m1['id']}", headers=headers)
    assert rem.status_code == 200
    assert client.get(f"/api/v1/media/{m1['id']}", headers=headers).status_code == 200

    # Delete album — original m2 MUST STILL EXIST in archive!
    del_alb = client.delete(f"/api/v1/albums/{album_id}", headers=headers)
    assert del_alb.status_code == 200
    assert client.get(f"/api/v1/albums/{album_id}", headers=headers).status_code == 404
    assert client.get(f"/api/v1/media/{m2['id']}", headers=headers).status_code == 200
