"""Deterministic scope-guard verification and polite reply draft builder (no AI)."""

import re

from app.brief import UNCONFIRMED_VALUE
from app.models import BriefField, ScopeItem
from app.vague_words import scan_vague_terms
from app.verify import quote_in_text

_PRICE_OR_PROMISE_RE = re.compile(
    r"(?:[$€£¥₹]\s*\d[\d,]*(?:\.\d+)?(?:\s*[kmb])?|\b\d[\d,]*(?:\.\d+)?\s*(?:usd|eur|gbp|inr|rs)\b|\b\d+\s*(?:days?|weeks?|months?|hours?)\b|\bwe\s+(?:will|promise|guarantee)\b)",
    re.IGNORECASE,
)


def _sanitize_draft_phrase(text: str) -> str:
    """Remove any accidental prices, time estimates, or promises from reply bullet text."""
    cleaned = _PRICE_OR_PROMISE_RE.sub("[to be discussed]", text)
    return re.sub(r"\s+", " ", cleaned).strip()


def verify_scope_items(
    items: list[ScopeItem],
    change_request_text: str,
    request_text: str,
    client_answers_text: str,
    confirmed_brief: list[BriefField],
) -> tuple[list[ScopeItem], list[str]]:
    """Verify every quote in ScopeItems against real text; drop or downgrade unverified quotes."""
    confirmed_chunks = [request_text]
    if client_answers_text.strip():
        confirmed_chunks.append(client_answers_text)
    for field in confirmed_brief:
        if field.value.strip() and field.value.strip() != UNCONFIRMED_VALUE:
            confirmed_chunks.append(field.value)
        if field.quote and field.quote.strip():
            confirmed_chunks.append(field.quote)
    brief_corpus = "\n".join(confirmed_chunks)

    verified: list[ScopeItem] = []
    warnings: list[str] = []

    for item in items:
        new_quote = item.new_quote
        brief_quote = item.brief_quote
        classification = item.classification
        reason = item.reason

        if new_quote and not quote_in_text(new_quote, change_request_text):
            warnings.append(
                f"Dropped unverified change-request quote for '{item.item}' (not found in the new message)."
            )
            new_quote = None

        if brief_quote and not quote_in_text(brief_quote, brief_corpus):
            warnings.append(
                f"Dropped unverified brief quote for '{item.item}' (not found in the confirmed brief)."
            )
            brief_quote = None

        if classification == "Already in scope" and (not brief_quote or not new_quote):
            classification = "Needs discussion"
            reason = (
                f"{reason} (Downgraded to Needs discussion: missing verified quote from both messages.)"
            ).strip()
        elif classification == "Conflicts with a confirmed item" and (
            not brief_quote or not new_quote
        ):
            classification = "Needs discussion"
            reason = (
                f"{reason} (Downgraded to Needs discussion: conflict requires verified quotes from both messages.)"
            ).strip()
        elif classification == "Already in scope" and scan_vague_terms(new_quote or ""):
            classification = "Needs discussion"
            reason = (
                f"{reason} (Flagged for discussion because the change message contains vague phrasing.)"
            ).strip()

        if new_quote is None and classification in (
            "Already in scope",
            "Conflicts with a confirmed item",
        ):
            classification = "Needs discussion"

        verified.append(
            item.model_copy(
                update={
                    "classification": classification,
                    "new_quote": new_quote,
                    "brief_quote": brief_quote,
                    "reason": reason,
                }
            )
        )

    if not verified:
        vague_hits = scan_vague_terms(change_request_text)
        note = (
            f"Contains vague term(s): {', '.join(v.term for v in vague_hits)}."
            if vague_hits
            else "Review this message manually against your confirmed brief."
        )
        verified.append(
            ScopeItem(
                id="sc-fallback-1",
                item="Review later client message",
                classification="Needs discussion",
                new_quote=change_request_text.strip()[:160],
                brief_quote=None,
                brief_field=None,
                reason=note,
            )
        )

    return verified, warnings


def build_polite_reply_draft(items: list[ScopeItem]) -> str:
    """Build a short, polite reply draft listing in-scope, new, and discussion items.

    Deterministically omits prices, timelines, and commitments.
    """
    in_scope = [i for i in items if i.classification == "Already in scope"]
    new_items = [i for i in items if i.classification == "New / not in the confirmed brief"]
    discuss = [
        i
        for i in items
        if i.classification in ("Conflicts with a confirmed item", "Needs discussion")
    ]

    lines = ["Hi! Thanks for sharing these updates. Here is how they map to our confirmed brief:", ""]

    if in_scope:
        lines.append("Already in scope:")
        for item in in_scope:
            lines.append(f"- {_sanitize_draft_phrase(item.item)}")
        lines.append("")

    if new_items:
        lines.append("New additions (not in the confirmed brief):")
        for item in new_items:
            lines.append(f"- {_sanitize_draft_phrase(item.item)}")
        lines.append("")

    if discuss:
        lines.append("Needs a quick decision:")
        for item in discuss:
            lines.append(f"- {_sanitize_draft_phrase(item.item)}")
        lines.append("")

    lines.append(
        "Please let me know which new or open items you would like to include so we can align on next steps."
    )
    return "\n".join(lines)
