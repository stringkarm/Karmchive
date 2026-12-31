from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.user import User
from app.models.vault import VaultItem
from tests.conftest import auth_headers, register_user


def _sample_init_payload() -> dict:
    return {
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
    }


def test_vault_zero_knowledge_isolation_and_reset(client: TestClient, db_session: Session) -> None:
    alice = register_user(client, email="alice_v@example.com", display_name="Alice")
    bob = register_user(client, email="bob_v@example.com", display_name="Bob")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    # Make Bob an admin to prove admins STILL cannot read Alice's vault!
    bob_row = db_session.query(User).filter(User.email == "bob_v@example.com").first()
    assert bob_row is not None
    bob_row.role = "admin"
    db_session.commit()

    # Initially uninitialized.
    cfg0 = client.get("/api/v1/vault/config", headers=ha).json()
    assert cfg0["initialized"] is False

    # Reject item creation before init.
    assert (
        client.post(
            "/api/v1/vault/items",
            json={"category": "login", "ciphertext_b64": "b3BhcXVlX2NpcGhlcnRleHRfMTIzNDU=", "iv_b64": "aXYxMjM0NTY3ODkwMTI="},
            headers=ha,
        ).status_code
        == 400
    )

    # Initialize vault; duplicate init rejected.
    init_resp = client.post("/api/v1/vault/init", json=_sample_init_payload(), headers=ha)
    assert init_resp.status_code == 201
    assert init_resp.json()["initialized"] is True
    assert init_resp.headers["cache-control"].startswith("no-store")
    assert client.post("/api/v1/vault/init", json=_sample_init_payload(), headers=ha).status_code == 409

    # Reject weak KDF iteration count.
    weak = _sample_init_payload()
    weak["kdf_iterations"] = 1000
    assert client.patch("/api/v1/vault/rewrap", json={
        "kdf_iterations": 1000,
        "kdf_salt_b64": weak["kdf_salt_b64"],
        "wrapped_key_passphrase_b64": weak["wrapped_key_passphrase_b64"],
        "wrapped_key_passphrase_iv_b64": weak["wrapped_key_passphrase_iv_b64"],
    }, headers=ha).status_code == 422

    # Save encrypted record.
    item_resp = client.post(
        "/api/v1/vault/items",
        json={
            "category": "login",
            "ciphertext_b64": "b3BhcXVlX2VuY3J5cHRlZF9wYXlsb2FkX2Jsb2I=",
            "iv_b64": "aXYxMjM0NTY3ODkwMTI=",
            "is_favorite": True,
        },
        headers=ha,
    )
    assert item_resp.status_code == 201
    item_id = item_resp.json()["id"]

    # Admin Bob CANNOT see Alice's vault config or items!
    assert client.get("/api/v1/vault/config", headers=hb).json()["initialized"] is False
    assert client.get("/api/v1/vault/items", headers=hb).json() == []
    assert client.patch(
        f"/api/v1/vault/items/{item_id}",
        json={"is_favorite": False},
        headers=hb,
    ).status_code == 404
    assert client.delete(f"/api/v1/vault/items/{item_id}", headers=hb).status_code == 404

    # Vault records NEVER appear in Global Search, Dashboard, or Trash.
    assert client.get("/api/v1/search?q=opaque", headers=ha).json()["total"] == 0
    assert client.get("/api/v1/dashboard", headers=ha).json()["stats"]["total_memories"] == 0
    assert client.get("/api/v1/trash", headers=ha).json()["total"] == 0

    # Activity log never records secret values.
    activity = client.get("/api/v1/users/me/activity", headers=ha).json()
    assert all("b3BhcXVl" not in str(a) for a in activity)

    # Confirm DB model holds only ciphertext & IV (no plaintext password column).
    assert not hasattr(VaultItem, "password")
    assert not hasattr(VaultItem, "username")
    assert not hasattr(VaultItem, "notes")

    # Update auto-lock settings & rewrap passphrase.
    assert client.patch("/api/v1/vault/settings", json={"auto_lock_minutes": 15}, headers=ha).json()["auto_lock_minutes"] == 15
    assert client.patch(
        "/api/v1/vault/rewrap",
        json={
            "kdf_iterations": 600000,
            "kdf_salt_b64": "bmV3c2FsdDEyMzQ1Njc4OTA=",
            "wrapped_key_passphrase_b64": "bmV3X3dyYXBwZWRfa2V5X2Jsb2JfMTIzNDU=",
            "wrapped_key_passphrase_iv_b64": "bmV3aXYxMjM0NTY3ODkw",
        },
        headers=ha,
    ).status_code == 200

    # Reset requires valid password + "WIPE VAULT".
    assert client.post("/api/v1/vault/reset", json={"account_password": "wrong", "confirmation": "WIPE VAULT"}, headers=ha).status_code == 401
    assert client.post("/api/v1/vault/reset", json={"account_password": "Memories2026!", "confirmation": "NO"}, headers=ha).status_code == 422
    assert client.post("/api/v1/vault/reset", json={"account_password": "Memories2026!", "confirmation": "WIPE VAULT"}, headers=ha).status_code == 200
    assert client.get("/api/v1/vault/config", headers=ha).json()["initialized"] is False
    assert client.get("/api/v1/vault/items", headers=ha).json() == []
