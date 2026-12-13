"""Deterministic brief and checklist builder (no AI calls)."""

from app.models import BriefField, ChecklistItem, Point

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
