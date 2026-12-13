"""Tests for Task 6: LLM timeout/backoff retries, Demo Mode, and security headers."""

import httpx
from fastapi.testclient import TestClient

from app import llm, main
from app.demo_data import DEMO_BANNER
from app.llm import LLMError


def test_llm_timeout_from_env_and_retries_on_429_5xx_timeout(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("LLM_API_KEY", "gsk_test")
    monkeypatch.setenv("LLM_TIMEOUT_SECONDS", "12.5")

    recorded_timeouts = []
    sleep_calls = []
    attempts = {"n": 0}

    class OkResp:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": '{"points": []}'}}]}

    class Err429Resp:
        status_code = 429

        def json(self):
            return {"error": {"message": "Rate limited"}}

    class FakeClient:
        def __init__(self, timeout):
            recorded_timeouts.append(timeout)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers, json):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise httpx.ReadTimeout("timeout")
            if attempts["n"] == 2:
                return Err429Resp()
            return OkResp()

    monkeypatch.setattr(llm.httpx, "Client", FakeClient)
    monkeypatch.setattr(llm.time, "sleep", lambda s: sleep_calls.append(s))

    result = llm.call_llm("sys", "usr")
    assert result == '{"points": []}'
    assert attempts["n"] == 3
    assert recorded_timeouts == [12.5, 12.5, 12.5]
    assert sleep_calls == [0.5, 1.0]


def test_llm_stops_after_max_two_retries_on_503(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("LLM_API_KEY", "gsk_test")
    attempts = {"n": 0}

    class Err503Resp:
        status_code = 503

        def json(self):
            return {"error": "Upstream overloaded"}

    class FakeClient:
        def __init__(self, timeout):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers, json):
            attempts["n"] += 1
            return Err503Resp()

    monkeypatch.setattr(llm.httpx, "Client", FakeClient)
    monkeypatch.setattr(llm.time, "sleep", lambda s: None)

    try:
        llm.call_llm("sys", "usr")
        assert False, "Expected LLMError after 3 attempts"
    except LLMError as exc:
        assert "503" in str(exc)
    assert attempts["n"] == 3


def test_demo_mode_works_for_builtin_sample_and_respects_feature_flag(monkeypatch):
    monkeypatch.setattr(main, "call_llm", lambda s, u: (_ for _ in ()).throw(LLMError("No key")))
    client = TestClient(main.app)

    res = client.post("/api/analyze", json={"request_text": "Build a modern website quickly."})
    assert res.status_code == 200
    body = res.json()
    assert body["demo_mode"] is True
    assert DEMO_BANNER in body["warnings"]
    brief_map = {b["field"]: b["value"] for b in body["brief"]}
    assert brief_map["Deliverable"] == "Website build"
    assert brief_map["Budget"] == "To be confirmed"

    monkeypatch.setenv("FEATURE_DEMO_MODE", "false")
    res_off = client.post("/api/analyze", json={"request_text": "Build a modern website quickly."})
    assert res_off.status_code == 200
    assert res_off.json()["demo_mode"] is False


def test_security_headers_attached_to_responses():
    client = TestClient(main.app)
    res = client.get("/health")
    assert res.status_code == 200
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["x-frame-options"] == "DENY"
    assert res.headers["referrer-policy"] == "no-referrer"
    assert res.headers["cache-control"] == "no-store"
