import io
from datetime import date, timedelta

from fastapi.testclient import TestClient
from PIL import Image

from tests.conftest import auth_headers, register_user


def _make_png_bytes(color: tuple[int, int, int] = (90, 110, 130)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), color=color).save(buf, format="PNG")
    return buf.getvalue()


def test_collaborative_albums_permissions_isolation_and_links(client: TestClient) -> None:
    alice = register_user(client, email="alice_col@example.com", display_name="Alice Owner")
    bob = register_user(client, email="bob_col@example.com", display_name="Bob Guest")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    # Alice creates TWO albums: one shared, one strictly private
    shared_album = client.post(
        "/api/v1/albums",
        json={"title": "Family Reunion", "category": "Family"},
        headers=ha,
    ).json()
    private_album = client.post(
        "/api/v1/albums",
        json={"title": "Private Diary Scans", "category": "Personal"},
        headers=ha,
    ).json()

    # Alice uploads one photo to each
    alice_shared_photo = client.post(
        "/api/v1/media/upload",
        files={"file": ("reunion.png", _make_png_bytes((200, 140, 100)), "image/png")},
        data={"caption": "Group shot", "album_id": shared_album["id"]},
        headers=ha,
    ).json()
    alice_private_photo = client.post(
        "/api/v1/media/upload",
        files={"file": ("secret_scan.png", _make_png_bytes((40, 40, 40)), "image/png")},
        data={"caption": "Do not share", "album_id": private_album["id"]},
        headers=ha,
    ).json()

    # Bob uploads his own photo to contribute later
    bob_photo = client.post(
        "/api/v1/media/upload",
        files={"file": ("bob_cake.png", _make_png_bytes((150, 180, 90)), "image/png")},
        data={"caption": "Birthday cake"},
        headers=hb,
    ).json()

    # Self-invite rejected
    assert (
        client.post(
            f"/api/v1/sharing/albums/{shared_album['id']}/collaborators",
            json={"email": "alice_col@example.com", "role": "viewer"},
            headers=ha,
        ).status_code
        == 400
    )

    # Alice invites Bob as viewer
    inv = client.post(
        f"/api/v1/sharing/albums/{shared_album['id']}/collaborators",
        json={"email": "bob_col@example.com", "role": "viewer"},
        headers=ha,
    )
    assert inv.status_code == 201, inv.text
    collab_id = inv.json()["id"]

    # Bob receives shared_invite notification
    bob_notifs = client.get("/api/v1/notifications", headers=hb).json()
    assert any(n["category"] == "shared_invite" for n in bob_notifs["items"])

    # Bob sees pending invite & accepts
    swm = client.get("/api/v1/sharing/shared-with-me", headers=hb).json()
    assert len(swm) == 1
    assert swm[0]["status"] == "pending"
    acc = client.post(f"/api/v1/sharing/invitations/{collab_id}/respond", json={"action": "accept"}, headers=hb)
    assert acc.status_code == 200, acc.text
    assert acc.json()["status"] == "accepted"

    # Bob can view ONLY the shared album — NEVER Alice's private album or owner-only endpoints
    shared_detail = client.get(f"/api/v1/sharing/shared-albums/{shared_album['id']}", headers=hb)
    assert shared_detail.status_code == 200
    assert [m["id"] for m in shared_detail.json()["media"]] == [alice_shared_photo["id"]]
    assert client.get(f"/api/v1/sharing/shared-albums/{private_album['id']}", headers=hb).status_code == 404
    assert client.get(f"/api/v1/albums/{shared_album['id']}", headers=hb).status_code == 404
    assert client.get(f"/api/v1/media/{alice_private_photo['id']}", headers=hb).status_code == 404

    # Viewer Bob gets 403 trying to add media
    assert (
        client.post(
            f"/api/v1/sharing/shared-albums/{shared_album['id']}/media",
            json={"media_ids": [bob_photo["id"]]},
            headers=hb,
        ).status_code
        == 403
    )

    # Alice upgrades Bob to editor
    upd = client.patch(
        f"/api/v1/sharing/albums/{shared_album['id']}/collaborators/{collab_id}",
        json={"role": "editor"},
        headers=ha,
    )
    assert upd.status_code == 200
    assert upd.json()["role"] == "editor"

    # Editor Bob contributes his own photo -> BOTH see it
    added = client.post(
        f"/api/v1/sharing/shared-albums/{shared_album['id']}/media",
        json={"media_ids": [bob_photo["id"]]},
        headers=hb,
    )
    assert added.status_code == 200
    assert len(added.json()["media"]) == 2

    alice_view = client.get(f"/api/v1/albums/{shared_album['id']}", headers=ha).json()
    assert len(alice_view["media"]) == 2

    # Bob gets 403 trying to remove Alice's photo, but 200 removing his own
    assert (
        client.delete(
            f"/api/v1/sharing/shared-albums/{shared_album['id']}/media/{alice_shared_photo['id']}",
            headers=hb,
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/v1/sharing/shared-albums/{shared_album['id']}/media/{bob_photo['id']}",
            headers=hb,
        ).status_code
        == 200
    )

    # Expiring private link: allow_download=False, zero owner email, increments view_count
    link = client.post(
        f"/api/v1/sharing/albums/{shared_album['id']}/links",
        json={"label": "Grandma link", "expires_in_days": 7, "allow_download": False},
        headers=ha,
    )
    assert link.status_code == 201
    link_id = link.json()["id"]
    token = link.json()["token"]

    pub = client.get(f"/api/v1/sharing/links/{token}")
    assert pub.status_code == 200
    assert pub.headers["cache-control"].startswith("no-store")
    assert "alice_col@example.com" not in pub.text
    assert all(m["download_url"] is None for m in pub.json()["media"])

    # Revoke link -> 404
    assert client.delete(f"/api/v1/sharing/albums/{shared_album['id']}/links/{link_id}", headers=ha).status_code == 200
    assert client.get(f"/api/v1/sharing/links/{token}").status_code == 404

    # Revoke Bob -> immediate 404 on shared album
    assert client.delete(f"/api/v1/sharing/albums/{shared_album['id']}/collaborators/{collab_id}", headers=ha).status_code == 200
    assert client.get(f"/api/v1/sharing/shared-albums/{shared_album['id']}", headers=hb).status_code == 404


def test_notifications_sync_preferences_dedupe_and_isolation(client: TestClient) -> None:
    alice = register_user(client, email="alice_ntf@example.com", display_name="Alice Ntf")
    bob = register_user(client, email="bob_ntf@example.com", display_name="Bob Ntf")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    # Add upcoming birthday (2 days from now) + unlocked Future Letter + completed backup
    soon = (date.today() + timedelta(days=2)).isoformat()
    past = (date.today() - timedelta(days=3)).isoformat()
    client.post(
        "/api/v1/calendar/events",
        json={"title": "Mom's Birthday", "event_type": "birthday", "event_date": soon, "is_recurring_yearly": True},
        headers=ha,
    )
    client.post(
        "/api/v1/letters",
        json={"title": "Read Me Now", "body_html": "<p>Hello!</p>", "unlock_date": past},
        headers=ha,
    )
    client.post("/api/v1/backups", json={"export_type": "metadata"}, headers=ha)

    # First fetch syncs real notifications
    r1 = client.get("/api/v1/notifications", headers=ha).json()
    cats = {n["category"] for n in r1["items"]}
    assert "birthday" in cats
    assert "letter_unlock" in cats
    assert "backup" in cats
    count1 = r1["total"]

    # Second fetch is idempotent (no duplicates!)
    r2 = client.get("/api/v1/notifications", headers=ha).json()
    assert r2["total"] == count1

    # Bob cannot see or mark Alice's notifications
    alice_notif_id = r1["items"][0]["id"]
    assert client.get("/api/v1/notifications", headers=hb).json()["total"] == 0
    assert client.post(f"/api/v1/notifications/{alice_notif_id}/read", headers=hb).status_code == 404
    assert client.delete(f"/api/v1/notifications/{alice_notif_id}", headers=hb).status_code == 404

    # Mark one read, mark all read, dismiss one
    assert client.post(f"/api/v1/notifications/{alice_notif_id}/read", headers=ha).json()["is_read"] is True
    assert client.post("/api/v1/notifications/read-all", headers=ha).status_code == 200
    assert client.get("/api/v1/notifications", headers=ha).json()["unread_count"] == 0
    assert client.delete(f"/api/v1/notifications/{alice_notif_id}", headers=ha).status_code == 200

    # Preference opt-out suppresses NEW birthday notifications
    client.patch(
        "/api/v1/users/me/preferences",
        json={"notification_preferences": {"birthdays": False}},
        headers=ha,
    )
    client.post(
        "/api/v1/calendar/events",
        json={"title": "Dad's Birthday", "event_type": "birthday", "event_date": soon},
        headers=ha,
    )
    r3 = client.get("/api/v1/notifications", headers=ha).json()
    assert all("Dad's Birthday" not in n["title"] for n in r3["items"])
