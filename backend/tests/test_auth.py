import pyotp
from fastapi.testclient import TestClient

from app.core.email import email_service
from tests.conftest import auth_headers, register_user


def test_register_defaults_and_duplicate_email(client: TestClient) -> None:
    data = register_user(client, email="alex@example.com", display_name="Alex Rivera")
    assert data["requires_2fa"] is False
    assert data["access_token"]
    assert data["refresh_token"]
    user = data["user"]
    assert user["email"] == "alex@example.com"
    assert user["profile"]["display_name"] == "Alex Rivera"
    assert user["preferences"]["timezone"] == "Asia/Manila"
    assert user["preferences"]["archive_default_private"] is True
    assert user["preferences"]["location_tracking_enabled"] is False
    assert user["email_verified"] is False
    assert len(email_service.outbox) == 1
    assert email_service.outbox[0].template == "email_verification"

    dup = client.post(
        "/api/v1/auth/register",
        json={"email": "ALEX@example.com", "password": "Memories2026!", "display_name": "Alex 2"},
    )
    assert dup.status_code == 409


def test_register_weak_password_rejected(client: TestClient) -> None:
    resp = client.post(
        "/api/v1/auth/register",
        json={"email": "weak@example.com", "password": "short", "display_name": "Weak"},
    )
    assert resp.status_code == 422


def test_login_refresh_rotation_and_logout(client: TestClient) -> None:
    reg = register_user(client)
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "maria@example.com", "password": "Memories2026!"},
        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36"},
    )
    assert login.status_code == 200
    tokens = login.json()
    old_refresh = tokens["refresh_token"]
    access = tokens["access_token"]

    bad_login = client.post(
        "/api/v1/auth/login",
        json={"email": "maria@example.com", "password": "WrongPassword1"},
    )
    assert bad_login.status_code == 401

    refreshed = client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert refreshed.status_code == 200
    new_tokens = refreshed.json()
    assert new_tokens["refresh_token"] != old_refresh

    # Old refresh token must fail after rotation.
    reused = client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert reused.status_code == 401

    # Logout immediately invalidates access & refresh tokens for this session.
    logout_resp = client.post("/api/v1/auth/logout", headers=auth_headers(new_tokens["access_token"]))
    assert logout_resp.status_code == 200
    me_after = client.get("/api/v1/users/me", headers=auth_headers(new_tokens["access_token"]))
    assert me_after.status_code == 401
    refresh_after = client.post("/api/v1/auth/refresh", json={"refresh_token": new_tokens["refresh_token"]})
    assert refresh_after.status_code == 401

    # First session from registration is still active.
    assert client.get("/api/v1/users/me", headers=auth_headers(reg["access_token"])).status_code == 200


def test_email_verification_single_use(client: TestClient) -> None:
    reg = register_user(client)
    token = email_service.outbox[-1].metadata["token"]

    ok = client.post("/api/v1/auth/verify-email", json={"token": token})
    assert ok.status_code == 200

    me = client.get("/api/v1/users/me", headers=auth_headers(reg["access_token"])).json()
    assert me["email_verified"] is True
    assert me["email_verified_at"] is not None

    # Token cannot be reused.
    replay = client.post("/api/v1/auth/verify-email", json={"token": token})
    assert replay.status_code == 400


def test_forgot_and_reset_password_revokes_all_sessions(client: TestClient) -> None:
    reg = register_user(client)
    email_service.clear_outbox()

    # Unknown email returns same generic 200 without sending mail.
    unknown = client.post("/api/v1/auth/forgot-password", json={"email": "nobody@example.com"})
    assert unknown.status_code == 200
    assert len(email_service.outbox) == 0

    known = client.post("/api/v1/auth/forgot-password", json={"email": "maria@example.com"})
    assert known.status_code == 200
    assert "token" not in known.text.lower()
    assert len(email_service.outbox) == 1
    reset_token = email_service.outbox[0].metadata["token"]

    reset = client.post(
        "/api/v1/auth/reset-password",
        json={"token": reset_token, "new_password": "NewMemories2027!"},
    )
    assert reset.status_code == 200

    # Prior session must be revoked.
    assert client.get("/api/v1/users/me", headers=auth_headers(reg["access_token"])).status_code == 401
    # Old password fails, new password succeeds.
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "maria@example.com", "password": "Memories2026!"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "maria@example.com", "password": "NewMemories2027!"},
        ).status_code
        == 200
    )


def test_two_factor_full_lifecycle(client: TestClient) -> None:
    reg = register_user(client)
    headers = auth_headers(reg["access_token"])

    setup = client.post("/api/v1/auth/2fa/setup", headers=headers)
    assert setup.status_code == 200
    setup_data = setup.json()
    secret = setup_data["secret"]
    assert setup_data["qr_code_data_uri"].startswith("data:image/png;base64,")

    # Wrong code rejected.
    bad_enable = client.post("/api/v1/auth/2fa/enable", json={"code": "000000"}, headers=headers)
    assert bad_enable.status_code == 400

    totp = pyotp.TOTP(secret)
    enable = client.post("/api/v1/auth/2fa/enable", json={"code": totp.now()}, headers=headers)
    assert enable.status_code == 200
    recovery_codes = enable.json()["recovery_codes"]
    assert len(recovery_codes) == 8

    # Password login now requires 2FA challenge.
    login_step1 = client.post(
        "/api/v1/auth/login",
        json={"email": "maria@example.com", "password": "Memories2026!"},
    )
    assert login_step1.status_code == 200
    s1_data = login_step1.json()
    assert s1_data["requires_2fa"] is True
    assert s1_data["access_token"] is None
    challenge = s1_data["challenge_token"]

    # Login succeeds with recovery code (once).
    step2 = client.post(
        "/api/v1/auth/login/2fa",
        json={"challenge_token": challenge, "code": recovery_codes[0]},
    )
    assert step2.status_code == 200
    assert step2.json()["access_token"]

    # Reusing the same recovery code fails.
    step2_replay = client.post(
        "/api/v1/auth/login/2fa",
        json={"challenge_token": challenge, "code": recovery_codes[0]},
    )
    assert step2_replay.status_code == 401

    # Login succeeds with live TOTP code.
    step2_totp = client.post(
        "/api/v1/auth/login/2fa",
        json={"challenge_token": challenge, "code": totp.now()},
    )
    assert step2_totp.status_code == 200

    # Disable 2FA requires password + valid code.
    disable = client.post(
        "/api/v1/auth/2fa/disable",
        json={"password": "Memories2026!", "code": totp.now()},
        headers=headers,
    )
    assert disable.status_code == 200

    normal_login = client.post(
        "/api/v1/auth/login",
        json={"email": "maria@example.com", "password": "Memories2026!"},
    )
    assert normal_login.status_code == 200
    assert normal_login.json()["requires_2fa"] is False


def test_session_listing_and_revocation(client: TestClient) -> None:
    s1 = register_user(client)
    s2 = client.post(
        "/api/v1/auth/login",
        json={"email": "maria@example.com", "password": "Memories2026!"},
        headers={"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1"},
    ).json()

    sessions = client.get("/api/v1/auth/sessions", headers=auth_headers(s1["access_token"])).json()
    assert len(sessions) == 2
    other = next(s for s in sessions if not s["is_current"])
    assert other["device_type"] == "mobile"

    revoke = client.delete(f"/api/v1/auth/sessions/{other['id']}", headers=auth_headers(s1["access_token"]))
    assert revoke.status_code == 200
    assert client.get("/api/v1/users/me", headers=auth_headers(s2["access_token"])).status_code == 401
