"""API tests: authentication, validation and the job lifecycle."""

import os
import time

import pytest

os.environ["ML_SERVICE_KEY"] = "test-key"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("ML_DATA_DIR", str(tmp_path))
    import importlib

    import app.main as main

    importlib.reload(main)
    from fastapi.testclient import TestClient

    with TestClient(main.app) as c:
        yield c


H = {"X-ML-Key": "test-key"}


def test_health_is_public_but_info_needs_key(client):
    assert client.get("/health").status_code == 200
    assert client.get("/v1/info").status_code == 401
    assert client.get("/v1/info", headers={"X-ML-Key": "wrong"}).status_code == 401
    r = client.get("/v1/info", headers=H)
    assert r.status_code == 200 and "arima" in r.json()["models"]


def test_validation_rejects_bad_payloads(client):
    bad = {"orgId": "o1", "series": [{"key": "a", "level": "planet", "start": "2026-01-01", "values": [1]}]}
    assert client.post("/v1/forecast/jobs", json=bad, headers=H).status_code == 422
    assert client.post("/v1/forecast/jobs", json={"orgId": "o1", "series": []}, headers=H).status_code == 422


def test_job_runs_in_background_and_returns_results(client):
    body = {
        "orgId": "o1",
        "models": ["arima"],
        "horizon": 14,
        "series": [
            {"key": "short", "level": "product", "name": "Short", "start": "2026-01-01", "values": [1] * 10},
            {"key": "ok", "level": "store", "name": "Store", "start": "2026-01-01", "values": [10, 12, 11, 13, 15, 20, 18] * 12},
        ],
    }
    r = client.post("/v1/forecast/jobs", json=body, headers=H)
    assert r.status_code == 202
    job_id = r.json()["id"]
    for _ in range(120):
        job = client.get(f"/v1/jobs/{job_id}", headers=H).json()
        if job["status"] in ("done", "failed"):
            break
        time.sleep(0.5)
    assert job["status"] == "done", job
    assert job["progress"] == {"done": 2, "total": 2}
    res = client.get(f"/v1/jobs/{job_id}/results", headers=H).json()["results"]
    by_key = {x["key"]: x for x in res}
    assert by_key["short"]["status"] == "insufficient"
    assert by_key["ok"]["status"] == "ready" and len(by_key["ok"]["forecasts"]["arima"]["mean"]) == 14


def test_customer_job_validation_and_small_data(client):
    c = {"id": "C1", "recencyDays": 5, "orders": 2, "revenue": 300, "frequency": 1, "recency": 20, "T": 25, "monetary": 150}
    assert client.post("/v1/customers/jobs", json={"orgId": "o1", "asOf": "2026-01-01", "customers": [c]}).status_code == 401
    bad = {**c, "recency": 30}  # recency cannot exceed T
    assert client.post("/v1/customers/jobs", json={"orgId": "o1", "asOf": "2026-01-01", "customers": [bad]}, headers=H).status_code == 422
    assert client.post("/v1/customers/jobs", json={"orgId": "o1", "asOf": "01/01/2026", "customers": [c]}, headers=H).status_code == 422
    r = client.post("/v1/customers/jobs", json={"orgId": "o1", "asOf": "2026-01-01", "customers": [c]}, headers=H)
    assert r.status_code == 202
    job_id = r.json()["id"]
    for _ in range(100):
        if client.get(f"/v1/jobs/{job_id}", headers=H).json()["status"] == "done":
            break
        time.sleep(0.05)
    out = client.get(f"/v1/jobs/{job_id}/results", headers=H).json()["results"][0]
    # One customer: nothing is invented, both parts say why.
    assert out["status"] == "insufficient"
    assert out["segmentation"]["status"] == "insufficient" and out["clv"]["status"] == "insufficient"
    assert out["customerResults"] == [{"id": "C1", "recencyDays": 5.0, "orders": 2, "revenue": 300.0}]
    info = client.get("/v1/info", headers=H).json()
    assert "bgnbd" in info["models"] and info["libraries"]["pymc-marketing"]
