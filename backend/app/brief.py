"""Deterministic brief and checklist builder (no AI calls)."""

from app.models import (
    BriefField,
    ChecklistItem,
    Point,
    ReadinessScore,
    VagueTerm,
    VerificationReport,
)

UNCONFIRMED_VALUE = "To be confirmed"

BRIEF_FIELD_SPEC: list[tuple[str, tuple[str, ...]]] = [
    ("Deliverable", ("deliverable",)),
    ("Scope / pages", ("constraint",)),
    ("Features", ("feature",)),
    ("Style", ("style",)),
    ("Deadline", ("date",)),
    ("Content provided by", ("content", "responsibility")),
    ("Budget", ("budget",)),
    ("Definition of done", ("done_definition",)),
]

FIELD_WEIGHTS: dict[str, int] = {
    "Deliverable": 20,
    "Scope / pages": 15,
    "Features": 15,
    "Budget": 15,
    "Deadline": 15,
    "Content provided by": 10,
    "Style": 5,
    "Definition of done": 5,
}

READINESS_THRESHOLD = 75
READINESS_FORMULA = (
    "Sum of confirmed field weights (Deliverable 20, Scope 15, Features 15, "
    "Budget 15, Deadline 15, Content 10, Style 5, Done 5 = 100), minus 3 pts "
    "per vague term (max -15) and 5 pts per unverified downgrade (max -15). "
    "Score >= 75: Ready to start."
)


def _is_verified_confirmed(point: Point) -> bool:
    """Return True only when a point is Confirmed, verified, and properly backed."""
    if point.label != "Confirmed" or point.unverified:
        return False
    if point.source == "user_confirmed":
        return bool(point.point.strip())
    return bool(point.quote and point.quote.strip())


def build_brief(points: list[Point]) -> tuple[list[BriefField], list[ChecklistItem]]:
    """Build fixed brief fields and deliverables/features checklist from verified Confirmed points."""
    confirmed_points = [p for p in points if _is_verified_confirmed(p)]

    brief_fields: list[BriefField] = []
    for field_name, categories in BRIEF_FIELD_SPEC:
        matching = [p for p in confirmed_points if p.category in categories]
        if not matching:
            brief_fields.append(
                BriefField(
                    field=field_name,
                    value=UNCONFIRMED_VALUE,
                    from_point_id=None,
                    quote=None,
                )
            )
            continue

        seen_texts: list[str] = []
        seen_quotes: list[str] = []
        for item in matching:
            text = item.point.strip()
            if text and text not in seen_texts:
                seen_texts.append(text)
            q_text = (item.quote or "").strip()
            if q_text and q_text not in seen_quotes:
                seen_quotes.append(q_text)

        brief_fields.append(
            BriefField(
                field=field_name,
                value="; ".join(seen_texts) if seen_texts else UNCONFIRMED_VALUE,
                from_point_id=matching[0].id if seen_texts else None,
                quote="; ".join(seen_quotes) if seen_quotes else None,
            )
        )

    checklist: list[ChecklistItem] = []
    seen_checklist_texts: set[str] = set()
    for point in confirmed_points:
        if point.category not in ("deliverable", "feature"):
            continue
        text = point.point.strip()
        if not text or text.lower() in seen_checklist_texts:
            continue
        seen_checklist_texts.add(text.lower())
        checklist.append(
            ChecklistItem(
                id=f"chk-{len(checklist) + 1}",
                text=text,
                done=False,
            )
        )

    return brief_fields, checklist


def compute_readiness(
    brief_fields: list[BriefField],
    vague_terms: list[VagueTerm],
    verification_report: VerificationReport | None = None,
) -> ReadinessScore:
    """Compute a deterministic 0-100 readiness score from verified brief coverage."""
    earned = 0
    breakdown: list[dict[str, str | int]] = []

    for item in brief_fields:
        weight = FIELD_WEIGHTS.get(item.field, 0)
        confirmed = item.value.strip() != UNCONFIRMED_VALUE and bool(item.value.strip())
        points_earned = weight if confirmed else 0
        earned += points_earned
        breakdown.append(
            {
                "label": item.field,
                "points": points_earned,
                "max_points": weight,
            }
        )

    vague_penalty = min(15, len(vague_terms) * 3)
    downgrade_count = verification_report.downgraded_to_missing if verification_report else 0
    downgrade_penalty = min(15, downgrade_count * 5)

    if vague_penalty:
        breakdown.append({"label": f"Vague terms ({len(vague_terms)})", "points": -vague_penalty, "max_points": 0})
    if downgrade_penalty:
        breakdown.append({"label": f"Downgraded quotes ({downgrade_count})", "points": -downgrade_penalty, "max_points": 0})

    score = max(0, min(100, earned - vague_penalty - downgrade_penalty))
    status = "Ready to start" if score >= READINESS_THRESHOLD else "Ask the client first"
    return ReadinessScore(
        score=score,
        status=status,
        formula=READINESS_FORMULA,
        breakdown=breakdown,
    )
