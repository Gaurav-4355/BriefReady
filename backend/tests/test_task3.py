"""Tests for Task 3: Verification Report, needs_human_review, why_label, readiness score, and feature flags."""

import json

from fastapi.testclient import TestClient

from app import main
from app.brief import build_brief, compute_readiness
from app.models import Point, VagueTerm
from app.verify import flag_scanner_disagreements, verify_with_report


def test_verification_report_counts_checked_verified_downgraded_and_facts():
    request_text = "Build a 5-page clinic site for an affordable price."
    points = [
        Point(
            id="p1",
            label="Confirmed",
            category="deliverable",
            point="5-page clinic site",
            quote="5-page clinic site",
            source="request",
        ),
        Point(
            id="p2",
            label="Confirmed",
            category="budget",
            point="Budget is $4,500",
            quote="affordable price",
            source="request",
        ),
        Point(
            id="p3",
            label="Confirmed",
            category="date",
            point="Due June 10",
            quote="Due June 10",
            source="request",
        ),
        Point(
            id="p4",
            label="Missing",
            category="content",
            point="Content owner missing",
            quote=None,
            source="request",
        ),
    ]

    verified, _, report = verify_with_report(points, request_text)
    assert report.quotes_checked == 3
    assert report.quotes_verified == 1
    assert report.downgraded_to_missing == 2
    assert report.facts_rejected == 1  # $4,500
    assert len(report.downgraded_items) == 2

    by_id = {p.id: p for p in verified}
    assert by_id["p1"].needs_human_review is False
    assert "verified word-for-word" in by_id["p1"].why_label.lower()
    assert by_id["p2"].needs_human_review is True
    assert "fact consistency" in by_id["p2"].why_label.lower()
    assert by_id["p3"].needs_human_review is True
    assert "downgraded" in by_id["p3"].why_label.lower()
    assert by_id["p4"].why_label


def test_scanner_disagreement_flags_confirmed_point_containing_vague_word():
    request_text = "Build a modern website quickly."
    points = [
        Point(
            id="p1",
            label="Confirmed",
            category="style",
            point="Modern website style",
            quote="modern website",
            source="request",
        )
    ]
    verified, _, _ = verify_with_report(points, request_text)
    flagged = flag_scanner_disagreements(verified, ai_vague_terms=[], request_text=request_text)
    assert flagged[0].needs_human_review is True
    assert any("rule scanner" in r.lower() for r in flagged[0].review_reasons)


def test_readiness_score_thresholds_and_formula():
    low_points = [
        Point(id="p1", label="Confirmed", category="deliverable", point="Website", quote="website", source="request")
    ]
    low_brief, _ = build_brief(low_points)
    low_score = compute_readiness(
        low_brief,
        [VagueTerm(term="modern", quote="modern", why="Subjective")],
        verification_report=None,
    )
    assert low_score.score == 17  # 20 - 3
    assert low_score.status == "Ask the client first"
    assert "Deliverable 20" in low_score.formula

    high_points = [
        Point(id="p1", label="Confirmed", category="deliverable", point="5-page site", quote="5-page site", source="request"),
        Point(id="p2", label="Confirmed", category="constraint", point="5 pages", quote="5 pages", source="request"),
        Point(id="p3", label="Confirmed", category="feature", point="Booking form", quote="booking form", source="request"),
        Point(id="p4", label="Confirmed", category="budget", point="$3,500", quote="$3,500", source="request"),
        Point(id="p5", label="Confirmed", category="date", point="May 20", quote="May 20", source="request"),
        Point(id="p6", label="Confirmed", category="content", point="Client provides copy", quote="Client provides copy", source="request"),
    ]
    high_brief, _ = build_brief(high_points)
    high_score = compute_readiness(high_brief, [], verification_report=None)
    assert high_score.score == 90
    assert high_score.status == "Ready to start"


def test_feature_flags_can_disable_enhancements_without_breaking_core(monkeypatch):
    mock_payload = {
        "points": [
            {
                "id": "p1",
                "label": "Confirmed",
                "category": "deliverable",
                "point": "Website",
                "quote": "website",
                "source": "request",
                "note": "Explicit",
                "unverified": False,
            },
            {
                "id": "p2",
                "label": "Confirmed",
                "category": "budget",
                "point": "$1,000",
                "quote": "cheap",
                "source": "request",
                "note": "Hallucinated price",
                "unverified": False,
            },
        ],
        "vague_terms": [],
        "questions": [],
    }
    monkeypatch.setattr(main, "call_llm", lambda s, u: json.dumps(mock_payload))
    monkeypatch.setenv("FEATURE_VERIFICATION_REPORT", "false")
    monkeypatch.setenv("FEATURE_NEEDS_REVIEW_BADGE", "false")
    monkeypatch.setenv("FEATURE_READINESS_SCORE", "false")

    client = TestClient(main.app)
    res = client.post("/api/analyze", json={"request_text": "Build a website for a cheap price."})
    assert res.status_code == 200
    body = res.json()
    assert body["verification_report"] is None
    assert body["readiness"] is None
    assert all(p["needs_human_review"] is False for p in body["points"])
    # Core verification still downgraded p2!
    by_id = {p["id"]: p for p in body["points"]}
    assert by_id["p2"]["label"] == "Missing"
