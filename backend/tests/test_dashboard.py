from fastapi.testclient import TestClient

from tests.conftest import auth_headers, register_user


def test_dashboard_returns_real_user_data_and_widget_customization(client: TestClient) -> None:
    reg = register_user(client, email="dash@example.com", display_name="Dash User")
    headers = auth_headers(reg["access_token"])

    dash = client.get("/api/v1/dashboard", headers=headers)
    assert dash.status_code == 200
    body = dash.json()
    assert body["stats"]["total_memories"] == 0
    assert body["storage"]["used_bytes"] == 0
    assert len(body["widgets"]) == 8
    assert len(body["recent_activity"]) >= 1
    assert body["recent_activity"][0]["action"] == "account.registered"

    # Reorder & hide a widget.
    reordered = [dict(w) for w in body["widgets"]]
    reordered[0]["visible"] = False
    reordered[0]["order"] = 7
    reordered[1]["order"] = 0
    for idx, w in enumerate(reordered[2:], start=1):
        w["order"] = idx

    save = client.patch("/api/v1/dashboard/widgets", json={"widgets": reordered}, headers=headers)
    assert save.status_code == 200
    saved_widgets = save.json()
    hidden = next(w for w in saved_widgets if w["id"] == "stats")
    assert hidden["visible"] is False

    # Reload dashboard and confirm persistence + activity log entry.
    dash2 = client.get("/api/v1/dashboard", headers=headers).json()
    assert dash2["widgets"][0]["id"] == "spotlight"
    assert any(a["action"] == "dashboard.customized" for a in dash2["recent_activity"])

    # Invalid widget id rejected.
    invalid = client.patch(
        "/api/v1/dashboard/widgets",
        json={"widgets": [{"id": "not_real", "label": "Fake", "visible": True, "order": 0}]},
        headers=headers,
    )
    assert invalid.status_code == 422


def test_dashboard_reflects_live_media_and_albums(client: TestClient) -> None:
    import io
    from PIL import Image

    reg = register_user(client, email="live_dash@example.com", display_name="Live Dash")
    headers = auth_headers(reg["access_token"])

    img = Image.new("RGB", (300, 200), color=(122, 92, 72))
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    alb = client.post("/api/v1/albums", json={"title": "Family Moments", "category": "Family"}, headers=headers).json()
    client.post(
        "/api/v1/media/upload",
        files={"file": ("family.png", buf.getvalue(), "image/png")},
        data={"caption": "Dinner night", "album_id": alb["id"]},
        headers=headers,
    )

    dash = client.get("/api/v1/dashboard", headers=headers).json()
    assert dash["stats"]["photos_count"] == 1
    assert dash["stats"]["albums_count"] == 1
    assert dash["stats"]["total_memories"] == 1
    assert len(dash["recent_photos"]) == 1
    assert len(dash["recent_albums"]) == 1
    assert dash["memory_of_the_day"] is not None
    assert dash["memory_of_the_day"]["caption"] == "Dinner night"
    assert dash["storage"]["used_bytes"] > 0
