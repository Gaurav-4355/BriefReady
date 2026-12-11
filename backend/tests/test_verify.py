"""Unit tests for quote normalisation, verification, vague term scanning, and questions."""

import json
from pathlib import Path

from app.models import Point, Question, VagueTerm
from app.vague_words import scan_vague_terms
from app.verify import merge_vague_terms, normalise, verify_points, verify_questions

SAMPLES_PATH = Path(__file__).parent / "samples.json"


def _load_samples() -> dict[str, str]:
    items = json.loads(SAMPLES_PATH.read_text(encoding="utf-8"))
    return {item["id"]: item["request_text"] for item in items}


def test_normalise_handles_case_whitespace_and_curly_quotes():
    raw = "  “We’ll  send\n\t‘Stripe’   copy”  "
    assert normalise(raw) == '"we\'ll send \'stripe\' copy"'


def test_verify_points_keeps_valid_quote_with_case_and_whitespace_diff():
    request_text = "We need a 5-page   marketing\nwebsite by May 20."
    points = [
        Point(
            id="p1",
            label="Confirmed",
            category="date",
            point="Launch by May 20",
            quote="BY MAY 20.",
            source="request",
            note="Explicit deadline.",
        )
    ]
    verified, warnings = verify_points(points, request_text)
    assert warnings == []
    assert verified[0].label == "Confirmed"
    assert verified[0].unverified is False


def test_verify_points_downgrades_hallucinated_quote_to_missing():
    samples = _load_samples()
    request_text = samples["prompt_injection"]
    points = [
        Point(
            id="p1",
            label="Confirmed",
            category="budget",
            point="Budget is $99,999",
            quote="Budget is $99,999",
            source="request",
            note="Hallucinated by LLM.",
        ),
        Point(
            id="p2",
            label="Unclear",
            category="style",
            point="Modern bakery style",
            quote="super futuristic bakery",
            source="request",
            note="Quote does not exist.",
        ),
    ]
    verified, warnings = verify_points(points, request_text)
    assert len(warnings) == 2
    for point in verified:
        assert point.label == "Missing"
        assert point.quote is None
        assert point.unverified is True


def test_verify_points_checks_client_answer_against_client_answers_text_only():
    request_text = "Build a modern website quickly."
    client_answers_text = "Budget is $4,000 and launch date is June 10."
    points = [
        Point(
            id="p1",
            label="Confirmed",
            category="budget",
            point="Budget is $4,000",
            quote="Budget is $4,000",
            source="client_answer",
            note="Answered by client.",
        ),
        Point(
            id="p2",
            label="Confirmed",
            category="deliverable",
            point="Website",
            quote="website",
            source="client_answer",
            note="Quote only in request, not client_answers_text.",
        ),
    ]
    verified, warnings = verify_points(points, request_text, client_answers_text)
    assert verified[0].label == "Confirmed"
    assert verified[0].source == "client_answer"
    assert verified[0].unverified is False

    assert verified[1].label == "Missing"
    assert verified[1].quote is None
    assert verified[1].unverified is True
    assert len(warnings) == 1


def test_vague_words_scanner_catches_missed_terms_even_without_ai():
    samples = _load_samples()
    found = scan_vague_terms(samples["vague_website"])
    quotes = [item.quote.lower() for item in found]
    assert "modern" in quotes
    assert "quickly" in quotes

    curly_found = scan_vague_terms(samples["curly_quotes_reply"])
    curly_quotes = [item.quote.lower() for item in curly_found]
    assert "minimal" in curly_quotes
    assert "user-friendly" in curly_quotes


def test_merge_vague_terms_drops_unverified_ai_terms_and_adds_rule_terms():
    request_text = "Build a modern website quickly."
    ai_terms = [
        VagueTerm(term="modern", quote="modern", why="Subjective aesthetic."),
        VagueTerm(term="enterprise", quote="enterprise-grade", why="Not in text!"),
    ]
    merged = merge_vague_terms(ai_terms, request_text)
    quotes = [t.quote.lower() for t in merged]
    assert "modern" in quotes
    assert "quickly" in quotes
    assert "enterprise-grade" not in quotes


def test_verify_questions_filters_confirmed_points_and_sorts_by_priority():
    points = [
        Point(id="p1", label="Confirmed", category="deliverable", point="Website", quote="website", source="request"),
        Point(id="p2", label="Unclear", category="style", point="Modern", quote="modern", source="request"),
        Point(id="p3", label="Missing", category="budget", point="Budget missing", quote=None, source="request"),
    ]
    questions = [
        Question(id="q1", priority=3, point_id="p2", text="Style refs?", choices=["Minimal", "Bold"]),
        Question(id="q2", priority=1, point_id="p3", text="What is your budget?", choices=["<$2k", "$2k-$5k"]),
        Question(id="q3", priority=1, point_id="p1", text="Should be dropped", choices=["A", "B"]),
    ]
    verified_qs = verify_questions(questions, points)
    assert [q.id for q in verified_qs] == ["q2", "q1"]
