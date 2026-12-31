import io

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy.orm import Session

from app.models.user import User
from tests.conftest import auth_headers, register_user


def _make_png_bytes(width: int = 300, height: int = 200, color: tuple[int, int, int] = (122, 92, 72)) -> bytes:
    img = Image.new("RGB", (width, height), color=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_profile_preferences_and_avatar_storage(client: TestClient) -> None:
    reg = register_user(client)
    headers = auth_headers(reg["access_token"])

    prof = client.patch(
        "/api/v1/users/me/profile",
        json={
            "display_name": "Maria Clara",
            "bio": "Collecting quiet sunsets and family recipes.",
            "birthday": "1998-05-14",
            "location_label": "Quezon City, PH",
        },
        headers=headers,
    )
    assert prof.status_code == 200
    assert prof.json()["profile"]["display_name"] == "Maria Clara"
    assert prof.json()["profile"]["birthday"] == "1998-05-14"

    prefs = client.patch(
        "/api/v1/users/me/preferences",
        json={"theme": "dark", "accent_color": "sage", "time_format": "24h", "timezone": "Asia/Tokyo"},
        headers=headers,
    )
    assert prefs.status_code == 200
    assert prefs.json()["preferences"]["theme"] == "dark"
    assert prefs.json()["preferences"]["accent_color"] == "sage"
    assert prefs.json()["preferences"]["timezone"] == "Asia/Tokyo"

    bad_tz = client.patch("/api/v1/users/me/preferences", json={"timezone": "Mars/Olympus"}, headers=headers)
    assert bad_tz.status_code == 422

    # Invalid file type rejected.
    bad_avatar = client.post(
        "/api/v1/users/me/avatar",
        files={"file": ("notimg.txt", b"hello world", "text/plain")},
        headers=headers,
    )
    assert bad_avatar.status_code == 415

    # Valid PNG avatar creates both original and thumbnail and tracks storage bytes.
    upload = client.post(
        "/api/v1/users/me/avatar",
        files={"file": ("me.png", _make_png_bytes(), "image/png")},
        headers=headers,
    )
    assert upload.status_code == 200
    data = upload.json()
    assert data["profile"]["has_avatar"] is True
    assert data["storage"]["used_bytes"] > 0

    thumb = client.get("/api/v1/users/me/avatar?variant=thumb", headers=headers)
    assert thumb.status_code == 200
    assert thumb.headers["content-type"] == "image/webp"

    orig = client.get("/api/v1/users/me/avatar?variant=original", headers=headers)
    assert orig.status_code == 200
    assert orig.headers["content-type"] == "image/png"

    delete_av = client.delete("/api/v1/users/me/avatar", headers=headers)
    assert delete_av.status_code == 200
    assert delete_av.json()["profile"]["has_avatar"] is False
    assert delete_av.json()["storage"]["used_bytes"] == 0


def test_strict_multi_user_isolation(client: TestClient) -> None:
    user_a = register_user(client, email="alice@example.com", display_name="Alice")
    user_b = register_user(client, email="bob@example.com", display_name="Bob")

    headers_a = auth_headers(user_a["access_token"])
    headers_b = auth_headers(user_b["access_token"])

    # Bob cannot revoke Alice's session.
    alice_sessions = client.get("/api/v1/auth/sessions", headers=headers_a).json()
    alice_sid = alice_sessions[0]["id"]
    attempt = client.delete(f"/api/v1/auth/sessions/{alice_sid}", headers=headers_b)
    assert attempt.status_code == 404

    # Alice uploads avatar; Bob still has no avatar.
    client.post(
        "/api/v1/users/me/avatar",
        files={"file": ("alice.png", _make_png_bytes(), "image/png")},
        headers=headers_a,
    )
    assert client.get("/api/v1/users/me/avatar", headers=headers_b).status_code == 404

    # Alice's profile update never affects Bob.
    client.patch("/api/v1/users/me/profile", json={"display_name": "Alice Secret"}, headers=headers_a)
    bob_me = client.get("/api/v1/users/me", headers=headers_b).json()
    assert bob_me["profile"]["display_name"] == "Bob"

    # Activity logs are isolated.
    bob_activity = client.get("/api/v1/users/me/activity", headers=headers_b).json()
    assert all("avatar" not in item["action"] for item in bob_activity)


def test_admin_rbac_enforcement(client: TestClient, db_session: Session) -> None:
    user = register_user(client, email="member@example.com", display_name="Member")
    member_headers = auth_headers(user["access_token"])

    forbidden = client.get("/api/v1/admin/overview", headers=member_headers)
    assert forbidden.status_code == 403

    admin = register_user(client, email="admin@example.com", display_name="Admin")
    admin_row = db_session.query(User).filter(User.email == "admin@example.com").first()
    assert admin_row is not None
    admin_row.role = "admin"
    db_session.commit()

    allowed = client.get("/api/v1/admin/overview", headers=auth_headers(admin["access_token"]))
    assert allowed.status_code == 200
    assert allowed.json()["total_users"] == 2


def test_change_password_and_account_deletion(client: TestClient) -> None:
    reg = register_user(client)
    headers = auth_headers(reg["access_token"])

    chg = client.post(
        "/api/v1/users/me/change-password",
        json={"current_password": "Memories2026!", "new_password": "ChangedPass2027!"},
        headers=headers,
    )
    assert chg.status_code == 200

    # Wrong confirmation rejected.
    bad_del = client.request(
        "DELETE",
        "/api/v1/users/me",
        json={"password": "ChangedPass2027!", "confirmation": "WRONG"},
        headers=headers,
    )
    assert bad_del.status_code == 422

    # Wrong password rejected.
    bad_pw = client.request(
        "DELETE",
        "/api/v1/users/me",
        json={"password": "WrongPassword1!", "confirmation": "DELETE"},
        headers=headers,
    )
    assert bad_pw.status_code == 401

    ok_del = client.request(
        "DELETE",
        "/api/v1/users/me",
        json={"password": "ChangedPass2027!", "confirmation": "DELETE"},
        headers=headers,
    )
    assert ok_del.status_code == 200
    assert client.get("/api/v1/users/me", headers=headers).status_code == 401
