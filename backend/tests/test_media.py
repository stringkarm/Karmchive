import io
import zipfile

from fastapi.testclient import TestClient
from PIL import Image

from tests.conftest import auth_headers, register_user


def _make_png(width: int = 640, height: int = 480, color: tuple[int, int, int] = (180, 120, 80)) -> bytes:
    img = Image.new("RGB", (width, height), color=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_fake_mp4(payload: bytes = b"\x00" * 64) -> bytes:
    # Minimal ISO BMFF header: 4-byte size + 'ftyp' + brand 'isom' + extra bytes
    return b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2mp41" + payload


def test_photo_upload_preserves_original_and_generates_derivatives(client: TestClient) -> None:
    reg = register_user(client)
    headers = auth_headers(reg["access_token"])
    raw_png = _make_png()

    up = client.post(
        "/api/v1/media/upload",
        files={"file": ("sunset.png", raw_png, "image/png")},
        data={
            "caption": "Manila Bay Sunset",
            "tags": "sunset, manila, favorites",
            "location_label": "Roxas Blvd",
            "taken_at": "2026-06-15T18:00:00Z",
        },
        headers=headers,
    )
    assert up.status_code == 201, up.text
    item = up.json()
    assert item["media_type"] == "photo"
    assert item["width"] == 640
    assert item["height"] == 480
    assert item["file_size_bytes"] == len(raw_png)
    assert item["thumbnail_size_bytes"] > 0
    assert item["thumbnail_url"]
    assert item["preview_url"]
    assert "sunset" in item["tags"]

    # Signed original URL returns exact untouched bytes!
    orig_resp = client.get(item["original_url"])
    assert orig_resp.status_code == 200
    assert orig_resp.content == raw_png

    # Signed thumbnail is WebP.
    thumb_resp = client.get(item["thumbnail_url"])
    assert thumb_resp.status_code == 200
    assert thumb_resp.headers["content-type"] == "image/webp"

    # Download endpoint sets attachment disposition.
    dl_resp = client.get(item["download_url"])
    assert dl_resp.status_code == 200
    assert "attachment" in dl_resp.headers.get("content-disposition", "")
    assert dl_resp.content == raw_png

    # Tampered signature rejected.
    tampered = item["original_url"][:-4] + "0000"
    assert client.get(tampered).status_code == 401

    # Unauthenticated request rejected.
    assert client.get(f"/api/v1/media/{item['id']}/file/original").status_code == 401

    # Storage accounting reflects original + thumbnail + preview.
    me = client.get("/api/v1/users/me", headers=headers).json()
    assert me["storage"]["used_bytes"] == item["file_size_bytes"] + item["thumbnail_size_bytes"]


def test_video_upload_range_streaming_and_validation(client: TestClient) -> None:
    reg = register_user(client)
    headers = auth_headers(reg["access_token"])

    # Bogus non-video .mp4 rejected.
    bad = client.post(
        "/api/v1/media/upload",
        files={"file": ("fake.mp4", b"not a real video file", "video/mp4")},
        headers=headers,
    )
    assert bad.status_code == 415

    # Unsupported extension rejected.
    bad_ext = client.post(
        "/api/v1/media/upload",
        files={"file": ("malware.exe", b"MZ123", "application/octet-stream")},
        headers=headers,
    )
    assert bad_ext.status_code == 415

    # Valid MP4 with poster image succeeds & supports HTTP Range 206.
    raw_mp4 = _make_fake_mp4(b"ABCDEFGH" * 20)
    poster = _make_png(320, 180)
    up = client.post(
        "/api/v1/media/upload",
        files={
            "file": ("birthday.mp4", raw_mp4, "video/mp4"),
            "poster": ("poster.png", poster, "image/png"),
        },
        data={"caption": "Birthday toast"},
        headers=headers,
    )
    assert up.status_code == 201, up.text
    vid = up.json()
    assert vid["media_type"] == "video"
    assert vid["thumbnail_url"] is not None

    ranged = client.get(vid["original_url"], headers={"Range": "bytes=0-15"})
    assert ranged.status_code == 206
    assert ranged.content == raw_mp4[0:16]
    assert ranged.headers["content-range"] == f"bytes 0-15/{len(raw_mp4)}"


def test_media_update_filter_sort_and_bulk_zip_download(client: TestClient) -> None:
    reg = register_user(client)
    headers = auth_headers(reg["access_token"])

    p1_bytes = _make_png(200, 200, (100, 100, 100))
    p2_bytes = _make_png(200, 200, (200, 150, 100))

    m1 = client.post(
        "/api/v1/media/upload",
        files={"file": ("pic.png", p1_bytes, "image/png")},
        data={"caption": "Alpha memory", "tags": "trip", "taken_at": "2025-01-01T10:00:00Z"},
        headers=headers,
    ).json()
    m2 = client.post(
        "/api/v1/media/upload",
        files={"file": ("pic.png", p2_bytes, "image/png")},
        data={"caption": "Beta memory", "tags": "home", "taken_at": "2026-01-01T10:00:00Z"},
        headers=headers,
    ).json()

    # Edit caption & favorite.
    upd = client.patch(
        f"/api/v1/media/{m1['id']}",
        json={"caption": "Alpha updated", "is_favorite": True, "tags": ["trip", "baguio"]},
        headers=headers,
    )
    assert upd.status_code == 200
    assert upd.json()["is_favorite"] is True

    # Filter by favorite & tag.
    favs = client.get("/api/v1/media?favorite=true", headers=headers).json()
    assert favs["total"] == 1
    assert favs["items"][0]["id"] == m1["id"]

    by_tag = client.get("/api/v1/media?tag=baguio", headers=headers).json()
    assert by_tag["total"] == 1

    # Bulk ZIP download deduplicates identical filenames & preserves exact bytes.
    zip_resp = client.post(
        "/api/v1/media/bulk/download",
        json={"media_ids": [m1["id"], m2["id"]]},
        headers=headers,
    )
    assert zip_resp.status_code == 200
    assert zip_resp.headers["content-type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(zip_resp.content)) as zf:
        names = sorted(zf.namelist())
        assert len(names) == 2
        assert names == ["pic.png", "pic_1.png"]
        contents = {zf.read(n) for n in names}
        assert p1_bytes in contents
        assert p2_bytes in contents

    # Bulk favorite off + bulk trash.
    client.post(
        "/api/v1/media/bulk/favorite",
        json={"media_ids": [m1["id"]], "is_favorite": False},
        headers=headers,
    )
    assert client.get("/api/v1/media?favorite=true", headers=headers).json()["total"] == 0

    client.post("/api/v1/media/bulk/trash", json={"media_ids": [m1["id"]]}, headers=headers)
    assert client.get("/api/v1/media", headers=headers).json()["total"] == 1


def test_direct_upload_init_complete_and_ownership(client: TestClient) -> None:
    import uuid
    from app.core.storage import get_storage_provider

    user1 = register_user(client, email="direct1@example.com")
    user2 = register_user(client, email="direct2@example.com")
    h1 = auth_headers(user1["access_token"])
    h2 = auth_headers(user2["access_token"])

    # Local storage returns proxy mode.
    init_ok = client.post(
        "/api/v1/media/direct/init",
        json={"filename": "phone.jpg", "mime_type": "image/jpeg", "file_size_bytes": 1024},
        headers=h1,
    )
    assert init_ok.status_code == 200
    assert init_ok.json()["mode"] == "proxy"

    # Unsupported file rejected.
    init_bad = client.post(
        "/api/v1/media/direct/init",
        json={"filename": "bad.exe", "mime_type": "application/octet-stream", "file_size_bytes": 100},
        headers=h1,
    )
    assert init_bad.status_code == 415

    # Oversized photo rejected.
    init_big = client.post(
        "/api/v1/media/direct/init",
        json={"filename": "huge.png", "mime_type": "image/png", "file_size_bytes": 60 * 1024 * 1024},
        headers=h1,
    )
    assert init_big.status_code == 413

    # Pre-seed a photo in storage under user1 and complete direct upload.
    me1 = client.get("/api/v1/users/me", headers=h1).json()
    uid1 = me1["id"]
    media_id = str(uuid.uuid4())
    key = f"{uid1}/media/{media_id}.png"
    png_bytes = _make_png(400, 300, (90, 90, 90))
    get_storage_provider().put_object("originals", key, png_bytes, "image/png")

    # Another user cannot claim user1's storage key.
    stolen = client.post(
        "/api/v1/media/direct/complete",
        data={
            "media_id": media_id,
            "storage_key": key,
            "original_filename": "stolen.png",
            "mime_type": "image/png",
        },
        headers=h2,
    )
    assert stolen.status_code == 403

    # Owner completes photo upload cleanly.
    done_photo = client.post(
        "/api/v1/media/direct/complete",
        data={
            "media_id": media_id,
            "storage_key": key,
            "original_filename": "gallery_photo.png",
            "mime_type": "image/png",
        },
        headers=h1,
    )
    assert done_photo.status_code == 201, done_photo.text
    p_item = done_photo.json()
    assert p_item["media_type"] == "photo"
    assert p_item["width"] == 400
    assert p_item["height"] == 300
    assert p_item["thumbnail_url"]
    assert client.get(p_item["original_url"]).content == png_bytes

    # Owner completes video upload cleanly with poster.
    vid_id = str(uuid.uuid4())
    vid_key = f"{uid1}/media/{vid_id}.mp4"
    mp4_bytes = _make_fake_mp4(b"V" * 128)
    get_storage_provider().put_object("originals", vid_key, mp4_bytes, "video/mp4")
    done_vid = client.post(
        "/api/v1/media/direct/complete",
        data={
            "media_id": vid_id,
            "storage_key": vid_key,
            "original_filename": "clip.mp4",
            "mime_type": "video/mp4",
        },
        files={"poster": ("poster.png", _make_png(160, 90), "image/png")},
        headers=h1,
    )
    assert done_vid.status_code == 201, done_vid.text
    v_item = done_vid.json()
    assert v_item["media_type"] == "video"
    assert v_item["thumbnail_url"] is not None

    # Owner completes photo upload via fast client-thumbnail path (poster + width/height).
    fast_id = str(uuid.uuid4())
    fast_key = f"{uid1}/media/{fast_id}.png"
    fast_png = _make_png(1200, 900, (30, 30, 30))
    get_storage_provider().put_object("originals", fast_key, fast_png, "image/png")
    done_fast = client.post(
        "/api/v1/media/direct/complete",
        data={
            "media_id": fast_id,
            "storage_key": fast_key,
            "original_filename": "fast_phone.png",
            "mime_type": "image/png",
            "width": "1200",
            "height": "900",
        },
        files={"poster": ("thumb.jpg", _make_png(300, 225, (60, 60, 60)), "image/png")},
        headers=h1,
    )
    assert done_fast.status_code == 201, done_fast.text
    f_item = done_fast.json()
    assert f_item["media_type"] == "photo"
    assert f_item["width"] == 1200
    assert f_item["height"] == 900
    assert f_item["thumbnail_url"] is not None
    assert client.get(f_item["thumbnail_url"]).headers["content-type"] == "image/webp"


def test_duplicate_check_replace_and_permanent_delete(client: TestClient) -> None:
    import uuid
    from app.core.storage import get_storage_provider

    reg = register_user(client, email="dupreplace@example.com")
    headers = auth_headers(reg["access_token"])

    orig_bytes = _make_png(200, 200, (120, 100, 80))
    up = client.post(
        "/api/v1/media/upload",
        files={"file": ("IMG_1001.png", orig_bytes, "image/png")},
        headers=headers,
    )
    assert up.status_code == 201
    existing = up.json()

    # Check duplicates catches case-insensitive filename + size match.
    chk = client.post(
        "/api/v1/media/check-duplicates",
        json={
            "files": [
                {"filename": "img_1001.png", "file_size_bytes": len(orig_bytes)},
                {"filename": "unique.png", "file_size_bytes": len(orig_bytes)},
            ]
        },
        headers=headers,
    )
    assert chk.status_code == 200
    dups = chk.json()["duplicates"]
    assert len(dups) == 1
    assert dups[0]["index"] == 0
    assert dups[0]["existing_id"] == existing["id"]

    # Replace existing media item via direct/complete preserving its ID.
    me = client.get("/api/v1/users/me", headers=headers).json()
    new_mid = str(uuid.uuid4())
    new_key = f"{me['id']}/media/{new_mid}.png"
    replacement_bytes = _make_png(320, 240, (20, 20, 20))
    get_storage_provider().put_object("originals", new_key, replacement_bytes, "image/png")

    rep = client.post(
        "/api/v1/media/direct/complete",
        data={
            "media_id": new_mid,
            "storage_key": new_key,
            "original_filename": "IMG_1001.png",
            "mime_type": "image/png",
            "replace_media_id": existing["id"],
            "width": "320",
            "height": "240",
        },
        files={"poster": ("thumb.png", _make_png(160, 120), "image/png")},
        headers=headers,
    )
    assert rep.status_code == 201, rep.text
    replaced = rep.json()
    assert replaced["id"] == existing["id"]
    assert replaced["width"] == 320
    assert client.get(replaced["original_url"]).content == replacement_bytes

    # Still only 1 item in gallery.
    assert client.get("/api/v1/media", headers=headers).json()["total"] == 1

    # Single permanent delete reclaims storage immediately.
    d_perm = client.delete(f"/api/v1/media/{existing['id']}?permanent=true", headers=headers)
    assert d_perm.status_code == 200
    assert client.get("/api/v1/media", headers=headers).json()["total"] == 0
    assert client.get("/api/v1/trash", headers=headers).json()["total"] == 0
    assert client.get("/api/v1/users/me", headers=headers).json()["storage"]["used_bytes"] == 0

    # Bulk permanent delete also reclaims storage immediately.
    a = client.post("/api/v1/media/upload", files={"file": ("b1.png", orig_bytes, "image/png")}, headers=headers).json()
    b = client.post("/api/v1/media/upload", files={"file": ("b2.png", orig_bytes, "image/png")}, headers=headers).json()
    bp = client.post(
        "/api/v1/media/bulk/trash",
        json={"media_ids": [a["id"], b["id"]], "permanent": True},
        headers=headers,
    )
    assert bp.status_code == 200
    assert client.get("/api/v1/media", headers=headers).json()["total"] == 0
    assert client.get("/api/v1/users/me", headers=headers).json()["storage"]["used_bytes"] == 0
