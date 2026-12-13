"""Tests for Task 5 backend multi-round change log and resolved/open counts."""

import json

from fastapi.testclient import TestClient

from app import main


def test_recheck_builds_before_after_change_log_and_counts(monkeypatch):
    mock_recheck = {
        "points": [
            {
                "id": "p1",
                "label": "Confirmed",
                "category": "deliverable",
                "point": "Website",
                "quote": "website",
                "source": "request",
                "note": "Original.",
                "unverified": False,
            },
            {
                "id": "p2",
                "label": "Confirmed",
                "category": "date",
                "point": "Launch by June 15",
                "quote": "Launch by June 15",
                "source": "client_answer",
                "note": "Answered in client reply.",
                "unverified": False,
            },
            {
                "id": "p3",
                "label": "Missing",
                "category": "budget",
                "point": "Budget missing",
                "quote": None,
                "source": "request",
                "note": "Still open.",
                "unverified": False,
            },
        ],
        "vague_terms": [],
        "questions": [],
    }
    monkeypatch.setattr(main, "call_llm", lambda s, u: json.dumps(mock_recheck))

    client = TestClient(main.app)
    res = client.post(
        "/api/recheck",
        json={
            "request_text": "Build a modern website quickly.",
            "client_answers_text": "Launch by June 15 please.",
            "previous_points": [
                {
                    "id": "p1",
                    "label": "Confirmed",
                    "category": "deliverable",
                    "point": "Website",
                    "quote": "website",
                    "source": "request",
                },
                {
                    "id": "p2",
                    "label": "Unclear",
                    "category": "date",
                    "point": "Timeline quickly",
                    "quote": "quickly",
                    "source": "request",
                },
                {
                    "id": "p3",
                    "label": "Missing",
                    "category": "budget",
                    "point": "Budget missing",
                    "quote": None,
                    "source": "request",
                },
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["resolved_count"] == 2
    assert body["open_count"] >= 1
    assert len(body["change_log"]) == 1
    assert "Deadline: Unclear -> Confirmed, client said: 'Launch by June 15'" == body["change_log"][0]["summary"]
