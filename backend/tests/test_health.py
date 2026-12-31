from fastapi.testclient import TestClient


def test_root_endpoint(client: TestClient) -> None:
    resp = client.get("/")
    assert resp.status_code == 200
    data = resp.json()
    assert data["app"] == "KARMCHIVE"
    assert "kept forever" in data["tagline"]


def test_health_endpoint(client: TestClient) -> None:
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["app"] == "KARMCHIVE"
    assert data["phase"] == "A"
    assert data["database"] == "connected"
