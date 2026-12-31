import io

from fastapi.testclient import TestClient
from PIL import Image

from tests.conftest import auth_headers, register_user


def _make_png() -> bytes:
    img = Image.new("RGB", (200, 200), color=(90, 120, 100))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_calendar_recurring_leap_year_on_this_day_and_timeline(client: TestClient) -> None:
    alice = register_user(client, email="alice_c@example.com", display_name="Alice")
    bob = register_user(client, email="bob_c@example.com", display_name="Bob")
    ha = auth_headers(alice["access_token"])
    hb = auth_headers(bob["access_token"])

    # Past-year photo (2024-05-14 04:00 UTC == 2024-05-14 12:00 Asia/Manila)
    photo = client.post(
        "/api/v1/media/upload",
        files={"file": ("may2024.png", _make_png(), "image/png")},
        data={
            "caption": "2024 Graduation",
            "taken_at": "2024-05-14T04:00:00Z",
            "tags": "graduation",
            "location_label": "Manila",
        },
        headers=ha,
    ).json()

    # Past-year journal entry (2025-05-14)
    client.post(
        "/api/v1/journals",
        json={
            "title": "One year after grad",
            "content_html": "<p>Feeling proud.</p>",
            "entry_date": "2025-05-14",
            "mood": "Proud",
            "is_draft": False,
        },
        headers=ha,
    )

    # Current-year journal (2026-05-14) — must NOT show up in On This Day for 2026-05-14!
    client.post(
        "/api/v1/journals",
        json={
            "title": "Today in 2026",
            "content_html": "<p>Present day note.</p>",
            "entry_date": "2026-05-14",
            "is_draft": False,
        },
        headers=ha,
    )

    # Recurring yearly birthday event (2000-05-14) + leap-day event (2020-02-29)
    bday = client.post(
        "/api/v1/calendar/events",
        json={
            "title": "Sister Birthday",
            "event_type": "birthday",
            "event_date": "2000-05-14",
            "is_recurring_yearly": True,
        },
        headers=ha,
    )
    assert bday.status_code == 201

    leap_ev = client.post(
        "/api/v1/calendar/events",
        json={
            "title": "Leap Anniversary",
            "event_type": "anniversary",
            "event_date": "2020-02-29",
            "is_recurring_yearly": True,
        },
        headers=ha,
    )
    assert leap_ev.status_code == 201

    # Calendar summary for May 2026 includes recurring birthday + 2026 journal.
    summary = client.get("/api/v1/calendar/summary?start_date=2026-05-01&end_date=2026-05-31", headers=ha).json()
    day_14 = summary["days"]["2026-05-14"]
    assert day_14["journals_count"] == 1
    assert day_14["events_count"] == 1
    assert "birthday" in day_14["event_types"]

    # Multiple photos on the same date: summary circle MUST pick the most recent photo.
    older = client.post(
        "/api/v1/media/upload",
        files={"file": ("morning.png", _make_png(), "image/png")},
        data={"caption": "Morning", "taken_at": "2026-05-20T01:00:00Z"},
        headers=ha,
    ).json()
    newer = client.post(
        "/api/v1/media/upload",
        files={"file": ("sunset.png", _make_png(), "image/png")},
        data={"caption": "Sunset", "taken_at": "2026-05-20T10:00:00Z"},
        headers=ha,
    ).json()
    may_summary = client.get("/api/v1/calendar/summary?start_date=2026-05-01&end_date=2026-05-31", headers=ha).json()
    assert newer["id"] in (may_summary["days"]["2026-05-20"]["sample_thumbnail_url"] or "")
    may_20 = client.get("/api/v1/calendar/day/2026-05-20", headers=ha).json()
    assert [p["id"] for p in may_20["photos"]] == [newer["id"], older["id"]]

    # Non-leap Feb 2026 clamps Feb 29 recurring event safely to Feb 28!
    feb_summary = client.get("/api/v1/calendar/summary?start_date=2026-02-01&end_date=2026-02-28", headers=ha).json()
    assert feb_summary["days"]["2026-02-28"]["events_count"] == 1

    # Calendar day detail returns combined memories.
    day_detail = client.get("/api/v1/calendar/day/2026-05-14", headers=ha).json()
    assert len(day_detail["journals"]) == 1
    assert len(day_detail["events"]) == 1

    # On This Day for 2026-05-14 groups 2025 (1y ago), 2024 (2y ago), 2000 (26y ago) and excludes 2026.
    otd = client.get("/api/v1/memories/on-this-day?target_date=2026-05-14", headers=ha).json()
    years = [g["year"] for g in otd["groups"]]
    assert 2026 not in years
    assert 2025 in years
    assert 2024 in years
    assert 2000 in years
    g2024 = next(g for g in otd["groups"] if g["year"] == 2024)
    assert g2024["years_ago"] == 2
    assert g2024["photos"][0]["id"] == photo["id"]

    # Unified Life Timeline across day/month/year granularities + custom date range.
    tl_year = client.get("/api/v1/memories/timeline?granularity=year", headers=ha).json()
    assert tl_year["total"] == 7
    assert 2026 in tl_year["available_years"] and 2024 in tl_year["available_years"]

    tl_range = client.get(
        "/api/v1/memories/timeline?date_from=2024-01-01&date_to=2025-12-31&item_type=all",
        headers=ha,
    ).json()
    assert tl_range["total"] == 2

    # Global search finds journal and event too.
    s_journal = client.get("/api/v1/search?q=proud&category=journal", headers=ha).json()
    assert len(s_journal["journals"]) == 1
    s_event = client.get("/api/v1/search?q=sister&category=event", headers=ha).json()
    assert len(s_event["events"]) == 1

    # Dashboard reports real journal count & total_memories.
    dash = client.get("/api/v1/dashboard", headers=ha).json()
    assert dash["stats"]["photos_count"] == 3
    assert dash["stats"]["journal_entries_count"] == 2
    assert dash["stats"]["total_memories"] == 7

    # Strict isolation: Bob sees zero of Alice's calendar, On This Day, or timeline.
    assert client.get("/api/v1/memories/on-this-day?target_date=2026-05-14", headers=hb).json()["total_memories"] == 0
    assert client.get("/api/v1/memories/timeline", headers=hb).json()["total"] == 0
    assert client.get("/api/v1/calendar/events", headers=hb).json() == []
    assert client.delete(f"/api/v1/calendar/events/{bday.json()['id']}", headers=hb).status_code == 404
