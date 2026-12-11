"""Deterministic verification of AI-proposed points, quotes, vague terms, and questions."""

import re

from app.models import Point, Question, VagueTerm
from app.vague_words import scan_vague_terms

_QUOTE_TRANSLATION = str.maketrans(
    {
        "\u2018": "'",
        "\u2019": "'",
        "\u2032": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2033": '"',
    }
)


def normalise(text: str) -> str:
    """Lowercase, unify curly/straight quotes, and collapse consecutive whitespace."""
    unified = text.translate(_QUOTE_TRANSLATION).lower()
    return re.sub(r"\s+", " ", unified).strip()


def quote_in_text(quote: str | None, source_text: str | None) -> bool:
    """Return True if quote is non-empty and appears in the normalised source_text."""
    if not quote or not source_text:
        return False
    norm_quote = normalise(quote)
    if not norm_quote:
        return False
    return norm_quote in normalise(source_text)


def verify_points(
    points: list[Point],
    request_text: str,
    client_answers_text: str | None = None,
) -> tuple[list[Point], list[str]]:
    """Verify every Confirmed or Unclear point against its source text.

    Any Confirmed or Unclear point whose quote is missing or not found in the
    normalised source text is downgraded to Missing with quote=None and unverified=True.
    """
    verified: list[Point] = []
    warnings: list[str] = []

    for point in points:
        if point.source == "user_confirmed":
            verified.append(point.model_copy(update={"unverified": False}))
            continue

        if point.label == "Missing":
            verified.append(point.model_copy(update={"quote": None, "unverified": False}))
            continue

        target_text = client_answers_text if point.source == "client_answer" else request_text
        if quote_in_text(point.quote, target_text):
            verified.append(point.model_copy(update={"unverified": False}))
            continue

        source_label = "client answers" if point.source == "client_answer" else "original request"
        warnings.append(
            f"Unverified quote for '{point.point}' was not found in {source_label}; downgraded to Missing."
        )
        verified.append(
            point.model_copy(
                update={
                    "label": "Missing",
                    "quote": None,
                    "unverified": True,
                }
            )
        )

    return verified, warnings


def merge_vague_terms(ai_terms: list[VagueTerm], request_text: str) -> list[VagueTerm]:
    """Keep verified AI vague terms and append any rule-based vague terms the AI missed."""
    merged: list[VagueTerm] = []
    seen_quotes: set[str] = set()

    for item in ai_terms:
        if not quote_in_text(item.quote, request_text):
            continue
        key = normalise(item.quote)
        if key not in seen_quotes:
            seen_quotes.add(key)
            merged.append(item)

    for rule_item in scan_vague_terms(request_text):
        norm_rule_quote = normalise(rule_item.quote)
        already_covered = any(
            norm_rule_quote == seen or norm_rule_quote in seen.split()
            for seen in seen_quotes
        )
        if not already_covered:
            seen_quotes.add(norm_rule_quote)
            merged.append(rule_item)

    return merged


def verify_questions(questions: list[Question], verified_points: list[Point]) -> list[Question]:
    """Filter questions to Unclear/Missing points and sort by priority (1 -> 3)."""
    open_point_ids = {
        p.id for p in verified_points if p.label in ("Unclear", "Missing")
    }
    valid_questions: list[Question] = []

    for question in questions:
        if question.point_id not in open_point_ids:
            continue
        clean_choices = [c.strip() for c in question.choices if c and c.strip()][:4]
        valid_questions.append(question.model_copy(update={"choices": clean_choices}))

    valid_questions.sort(key=lambda q: q.priority)
    return valid_questions
