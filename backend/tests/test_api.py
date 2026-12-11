"""API integration tests with mocked LLM responses and error/retry paths."""

import json
from pathlib import Path

from fastapi.testclient import TestClient

from app import llm, main
from app.brief import UNCONFIRMED_VALUE
from app.llm import LLMError

SAMPLES_PATH = Path(__file__).parent / "samples.json"


def _load_samples() -> dict[str, str]:
    items = json.loads(SAMPLES_PATH.read_text(encoding="utf-8"))
    return {item["id"]: item["request_text"] for item in items}


def test_analyze_valid_llm_response_verifies_quotes_and_builds_brief(monkeypatch):
    samples = _load_samples()
    request_text = samples["detailed_saas_landing"]

    mock_payload = {
        "points": [
            {
                "id": "p1",
                "label": "Confirmed",
                "category": "deliverable",
                "point": "5-page dental clinic marketing website",
                "quote": "5-page marketing website for our dental clinic",
                "source": "request",
                "note": "Clearly stated.",
                "unverified": False,
            },
            {
                "id": "p2",
                "label": "Confirmed",
                "category": "budget",
                "point": "$3,500",
                "quote": "Budget is $3,500.",
                "source": "request",
                "note": "Explicit budget.",
                "unverified": False,
            },
            {
                "id": "p3",
                "label": "Confirmed",
                "category": "date",
                "point": "Invented date",
                "quote": "Launch by December 31",
                "source": "request",
                "note": "Hallucinated.",
                "unverified": False,
            },
        ],
        "vague_terms": [],
        "questions": [
            {
                "id": "q1",
                "priority": 1,
                "point_id": "p3",
                "text": "Can you confirm the exact launch deadline?",
                "choices": ["May 20", "June 1"],
            }
        ],
    }

    monkeypatch.setattr(main, "call_llm", lambda system, user: json.dumps(mock_payload))
    client = TestClient(main.app)
    res = client.post("/api/analyze", json={"request_text": request_text})
    assert res.status_code == 200
    body = res.json()

    brief_map = {item["field"]: item["value"] for item in body["brief"]}
    assert brief_map["Deliverable"] == "5-page dental clinic marketing website"
    assert brief_map["Budget"] == "$3,500"
    # Hallucinated p3 quote was downgraded to Missing, so Deadline must be To be confirmed
    assert brief_map["Deadline"] == UNCONFIRMED_VALUE
    assert len(body["warnings"]) == 1
    assert any(p["id"] == "p3" and p["label"] == "Missing" and p["unverified"] for p in body["points"])
    assert len(body["questions"]) == 1


def test_analyze_invalid_json_retries_once_then_returns_safe_fallback(monkeypatch):
    calls = {"count": 0}

    def broken_llm(system: str, user: str) -> str:
        calls["count"] += 1
        return "not valid json {{"

    monkeypatch.setattr(main, "call_llm", broken_llm)
    client = TestClient(main.app)
    res = client.post("/api/analyze", json={"request_text": "Build a modern website quickly."})
    assert res.status_code == 200
    assert calls["count"] == 2

    body = res.json()
    assert len(body["warnings"]) == 1
    assert all(item["value"] == UNCONFIRMED_VALUE for item in body["brief"])
    # Rule-based vague term scanner still catches modern & quickly
    quotes = [v["quote"].lower() for v in body["vague_terms"]]
    assert "modern" in quotes
    assert "quickly" in quotes


def test_analyze_llm_down_returns_friendly_warning_and_rule_based_vague_terms(monkeypatch):
    def down_llm(system: str, user: str) -> str:
        raise LLMError("Grok API timeout")

    monkeypatch.setattr(main, "call_llm", down_llm)
    client = TestClient(main.app)
    res = client.post("/api/analyze", json={"request_text": "Logo ASAP and simple clean layout"})
    assert res.status_code == 200
    body = res.json()

    assert "unavailable" in body["warnings"][0].lower()
    assert all(item["value"] == UNCONFIRMED_VALUE for item in body["brief"])
    quotes = [v["quote"].lower() for v in body["vague_terms"]]
    assert "asap" in quotes
    assert "simple" in quotes
    assert "clean" in quotes


def test_recheck_confirms_point_only_when_quote_exists_in_client_answers(monkeypatch):
    mock_recheck_payload = {
        "points": [
            {
                "id": "p1",
                "label": "Confirmed",
                "category": "deliverable",
                "point": "Website",
                "quote": "website",
                "source": "request",
                "note": "Original request.",
                "unverified": False,
            },
            {
                "id": "p2",
                "label": "Confirmed",
                "category": "budget",
                "point": "$2,500 fixed budget",
                "quote": "Our budget is $2,500",
                "source": "client_answer",
                "note": "Confirmed in client reply.",
                "unverified": False,
            },
            {
                "id": "p3",
                "label": "Confirmed",
                "category": "date",
                "point": "June 1",
                "quote": "By June 1",
                "source": "client_answer",
                "note": "Fabricated by AI.",
                "unverified": False,
            },
        ],
        "vague_terms": [],
        "questions": [],
    }

    monkeypatch.setattr(main, "call_llm", lambda system, user: json.dumps(mock_recheck_payload))
    client = TestClient(main.app)
    res = client.post(
        "/api/recheck",
        json={
            "request_text": "Build a modern website quickly.",
            "client_answers_text": "Our budget is $2,500. Timeline is still flexible.",
            "previous_points": [],
        },
    )
    assert res.status_code == 200
    body = res.json()

    brief_map = {item["field"]: item["value"] for item in body["brief"]}
    assert brief_map["Budget"] == "$2,500 fixed budget"
    assert brief_map["Deadline"] == UNCONFIRMED_VALUE
    assert len(body["warnings"]) == 1


def test_analyze_rejects_empty_ish_or_too_long_requests():
    samples = _load_samples()
    client = TestClient(main.app)

    res_blank = client.post("/api/analyze", json={"request_text": samples["empty_ish"]})
    assert res_blank.status_code == 422

    res_short = client.post("/api/analyze", json={"request_text": "hi"})
    assert res_short.status_code == 422

    res_long = client.post("/api/analyze", json={"request_text": "a" * 6001})
    assert res_long.status_code == 422


def test_grok_llm_adapter_uses_xai_endpoint_and_handles_missing_key(monkeypatch):
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("XAI_API_KEY", raising=False)
    monkeypatch.delenv("GROK_API_KEY", raising=False)
    monkeypatch.setenv("LLM_PROVIDER", "grok")

    try:
        llm.call_llm("sys", "usr")
        assert False, "Expected LLMError when API key is missing"
    except LLMError as exc:
        assert "Missing API key" in str(exc)

    captured = {}

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": '{"points": []}'}}]}

    class FakeClient:
        def __init__(self, timeout):
            captured["timeout"] = timeout

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers, json):
            captured["url"] = url
            captured["headers"] = headers
            captured["json"] = json
            return FakeResponse()

    monkeypatch.setenv("XAI_API_KEY", "xai-test-key")
    monkeypatch.setenv("LLM_MODEL", "grok-3-mini")
    monkeypatch.setattr(llm.httpx, "Client", FakeClient)

    result = llm.call_llm("system prompt", "user prompt")
    assert result == '{"points": []}'
    assert captured["url"] == "https://api.x.ai/v1/chat/completions"
    assert captured["headers"]["Authorization"] == "Bearer xai-test-key"
    assert captured["json"]["model"] == "grok-3-mini"
    assert captured["json"]["response_format"] == {"type": "json_object"}


def test_groq_key_autoroutes_and_handles_string_error_payload(monkeypatch):
    captured = {}

    class FakeOkResponse:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": '{"points": []}'}}]}

    class FakeErrResponse:
        status_code = 400

        def json(self):
            return {"error": "Invalid key format"}

    class FakeClient:
        def __init__(self, timeout):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers, json):
            captured["url"] = url
            captured["model"] = json["model"]
            if captured.get("fail"):
                return FakeErrResponse()
            return FakeOkResponse()

    monkeypatch.setenv("LLM_PROVIDER", "grok")
    monkeypatch.setenv("LLM_API_KEY", "gsk_test_key_123")
    monkeypatch.setenv("LLM_MODEL", "grok-3-mini")
    monkeypatch.setattr(llm.httpx, "Client", FakeClient)

    result = llm.call_llm("system", "user")
    assert result == '{"points": []}'
    assert captured["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert captured["model"] == "llama-3.3-70b-versatile"

    captured["fail"] = True
    try:
        llm.call_llm("system", "user")
        assert False, "Expected LLMError on HTTP 400"
    except LLMError as exc:
        assert "Invalid key format" in str(exc)


