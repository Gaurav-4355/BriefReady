"""Deterministic verification of AI-proposed points, quotes, facts, vague terms, and questions."""

import re

from app.models import Point, Question, VagueTerm
from app.vague_words import scan_vague_terms

MIN_QUOTE_LENGTH = 3
BROAD_QUOTE_RATIO = 0.80

STOP_WORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "for",
        "from",
        "has",
        "have",
        "i",
        "in",
        "is",
        "it",
        "me",
        "my",
        "of",
        "on",
        "or",
        "our",
        "that",
        "the",
        "this",
        "to",
        "was",
        "we",
        "were",
        "with",
        "you",
        "your",
    }
)

STANDARD_DECISIONS: list[tuple[str, str, str]] = [
    ("constraint", "Scope / pages not specified", "Client has not stated the number of pages, screens, or scope bounds."),
    ("feature", "Key features not specified", "Client has not listed specific required functionality."),
    ("content", "Content owner not specified", "Client has not clarified who provides copy, photos, or brand assets."),
    ("date", "Deadline or launch date not settled", "Client has not given a concrete deadline or target date."),
    ("budget", "Budget range not provided", "Client has not stated a budget or price ceiling."),
    ("done_definition", "Definition of done not defined", "Client has not defined acceptance criteria for finished work."),
    ("style", "Visual style direction not settled", "Client has not specified concrete visual style or references."),
    ("responsibility", "Hosting and maintenance owner not defined", "Client has not clarified who handles hosting, launch, and upkeep."),
]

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

_URL_RE = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_HEX_RE = re.compile(r"#[0-9a-f]{3,8}\b", re.IGNORECASE)
_CURRENCY_RE = re.compile(
    r"(?:[$€£¥₹]\s*\d[\d,]*(?:\.\d+)?(?:\s*[kmb])?|\b\d[\d,]*(?:\.\d+)?\s*(?:usd|eur|gbp|inr|rs)\b)",
    re.IGNORECASE,
)
_DATE_RE = re.compile(
    r"\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*\d{2,4})?\b|\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b",
    re.IGNORECASE,
)
_NUMBER_RE = re.compile(r"\b\d[\d,]*(?:\.\d+)?%?\b")


def normalise(text: str) -> str:
    """Lowercase, unify curly/straight quotes, and collapse consecutive whitespace."""
    unified = text.translate(_QUOTE_TRANSLATION).lower()
    return re.sub(r"\s+", " ", unified).strip()


def _is_meaningful_quote(norm_quote: str) -> bool:
    """Return True if quote meets minimum length and contains non-stop-word tokens."""
    if len(norm_quote) < MIN_QUOTE_LENGTH:
        return False
    tokens = re.findall(r"\w+", norm_quote)
    if not tokens:
        return False
    return any(tok not in STOP_WORDS for tok in tokens)


def quote_in_text(quote: str | None, source_text: str | None) -> bool:
    """Return True if quote is meaningful and appears on word boundaries in normalised source_text."""
    if not quote or not source_text:
        return False
    norm_quote = normalise(quote)
    if not _is_meaningful_quote(norm_quote):
        return False
    norm_source = normalise(source_text)
    if not norm_source:
        return False

    escaped = re.escape(norm_quote)
    prefix = r"(?<!\w)" if re.match(r"^\w", norm_quote) else ""
    suffix = r"(?!\w)" if re.search(r"\w$", norm_quote) else ""
    pattern = re.compile(f"{prefix}{escaped}{suffix}")
    return bool(pattern.search(norm_source))


def _compact_digits(text: str) -> str:
    """Remove commas inside numeric literals so 5,000 matches 5000."""
    return re.sub(r"(?<=\d),(?=\d)", "", text)


def _extract_factual_tokens(text: str) -> list[str]:
    """Extract URLs, hex colours, currencies, dates, and numeric tokens from text."""
    norm = normalise(text)
    facts: list[str] = []
    for regex in (_URL_RE, _HEX_RE, _CURRENCY_RE, _DATE_RE, _NUMBER_RE):
        for match in regex.finditer(norm):
            token = match.group(0).strip(".,;)")
            if token and token not in facts:
                facts.append(token)
    return facts


def check_fact_consistency(point_text: str, quote_text: str) -> list[str]:
    """Return factual tokens present in point_text that do NOT appear in quote_text."""
    quote_norm = _compact_digits(normalise(quote_text))
    missing: list[str] = []
    for token in _extract_factual_tokens(point_text):
        compact_token = _compact_digits(token)
        if compact_token in quote_norm:
            continue
        # Handle leading/trailing word boundary for short plain numbers
        if re.fullmatch(r"\d+(?:\.\d+)?%?", compact_token):
            if re.search(rf"(?<!\w){re.escape(compact_token)}(?!\w)", quote_norm):
                continue
        missing.append(token)
    return missing


def _deduplicate_points(points: list[Point]) -> list[Point]:
    """Deduplicate overlapping points, keeping highest-trust status first."""
    rank = {"Confirmed": 0, "Unclear": 1, "Missing": 2}
    ordered = sorted(
        enumerate(points),
        key=lambda pair: (rank.get(pair[1].label, 3), pair[0]),
    )
    deduped: list[tuple[int, Point]] = []
    seen_point_keys: set[tuple[str, str]] = set()
    seen_quote_keys: set[tuple[str, str]] = set()

    for orig_idx, point in ordered:
        point_key = (point.category, normalise(point.point))
        quote_key = (point.category, normalise(point.quote)) if point.quote else None
        if point_key in seen_point_keys:
            continue
        if quote_key and quote_key in seen_quote_keys:
            continue
        seen_point_keys.add(point_key)
        if quote_key:
            seen_quote_keys.add(quote_key)
        deduped.append((orig_idx, point))

    deduped.sort(key=lambda pair: pair[0])
    return [p for _, p in deduped]


def ensure_standard_decisions(points: list[Point]) -> list[Point]:
    """Ensure every standard project decision category has at least one point."""
    present_categories = {p.category for p in points}
    augmented = list(points)
    for category, summary, note in STANDARD_DECISIONS:
        if category not in present_categories:
            augmented.append(
                Point(
                    id=f"std-{category}",
                    label="Missing",
                    category=category,
                    point=summary,
                    quote=None,
                    source="request",
                    note=note,
                    unverified=False,
                )
            )
    return augmented


def verify_points(
    points: list[Point],
    request_text: str,
    client_answers_text: str | None = None,
) -> tuple[list[Point], list[str]]:
    """Verify every Confirmed or Unclear point against its source text and fact consistency."""
    verified: list[Point] = []
    warnings: list[str] = []
    norm_request = normalise(request_text)

    for point in points:
        if point.source == "user_confirmed":
            verified.append(point.model_copy(update={"unverified": False}))
            continue

        if point.label == "Missing":
            verified.append(point.model_copy(update={"quote": None, "unverified": False}))
            continue

        target_text = client_answers_text if point.source == "client_answer" else request_text
        if not quote_in_text(point.quote, target_text):
            source_label = "client answers" if point.source == "client_answer" else "original request"
            warnings.append(
                f"Unverified quote for '{point.point}' was not found as a valid phrase in {source_label}; downgraded to Missing."
            )
            verified.append(
                point.model_copy(
                    update={"label": "Missing", "quote": None, "unverified": True}
                )
            )
            continue

        unmatched_facts = check_fact_consistency(point.point, point.quote or "")
        if unmatched_facts:
            warnings.append(
                f"Fact consistency check failed for '{point.point}' (not in quote: {', '.join(unmatched_facts)}); downgraded to Missing."
            )
            verified.append(
                point.model_copy(
                    update={"label": "Missing", "quote": None, "unverified": True}
                )
            )
            continue

        if point.label == "Confirmed" and point.source == "request" and norm_request:
            ratio = len(normalise(point.quote or "")) / len(norm_request)
            if ratio > BROAD_QUOTE_RATIO:
                pct = round(ratio * 100)
                warnings.append(
                    f"Broad quote for '{point.point}' covers {pct}% of the request (>80%); consider narrowing the quote."
                )

        verified.append(point.model_copy(update={"unverified": False}))

    return _deduplicate_points(verified), warnings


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
