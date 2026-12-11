"""Deterministic rule-based scanner for vague terms in client requests."""

import re

from app.models import VagueTerm

# Ordered longest/most-specific phrases first so multi-word phrases match before single words.
VAGUE_WORD_RULES: list[tuple[str, str]] = [
    ("user-friendly", "What specific usability goals or user flows matter most?"),
    ("user friendly", "What specific usability goals or user flows matter most?"),
    ("high quality", "What quality standard, benchmark, or reference examples define this?"),
    ("mobile-friendly", "Which screen sizes or mobile browsers must be supported?"),
    ("mobile friendly", "Which screen sizes or mobile browsers must be supported?"),
    ("something like", "Which exact features or style elements from that reference do you want?"),
    ("asap", "What exact calendar date or time window do you need this delivered by?"),
    ("quickly", "What exact target launch date or turnaround timeline do you expect?"),
    ("soon", "What exact target date or week counts as on time?"),
    ("fast", "Are you referring to delivery timeline or page load speed, and what is the target?"),
    ("modern", "Which 2-3 reference websites or visual styles match what 'modern' means to you?"),
    ("simple", "Which pages or features are included vs. intentionally left out?"),
    ("clean", "Do you mean minimal layout, specific colors, or lots of whitespace?"),
    ("minimal", "Which elements should stay on screen and what examples match your taste?"),
    ("minimalist", "Which elements should stay on screen and what examples match your taste?"),
    ("professional", "What tone, brand guidelines, or industry examples feel professional to you?"),
    ("nice", "What visual style, layout, or reference sites match what you have in mind?"),
    ("sleek", "Can you share 1-2 visual examples that feel sleek for your brand?"),
    ("intuitive", "Which primary user actions should require zero explanation?"),
    ("affordable", "What specific budget range are you targeting?"),
    ("cheap", "What maximum budget range are you working within?"),
    ("flexible", "What are the acceptable upper and lower bounds for scope, timeline, or budget?"),
    ("etc", "What exact remaining items belong in that list?"),
]


def scan_vague_terms(request_text: str) -> list[VagueTerm]:
    """Scan request_text for rule-based vague terms and return exact matched quotes."""
    if not request_text:
        return []

    matches: list[tuple[int, int, VagueTerm]] = []
    occupied_spans: list[tuple[int, int]] = []

    for term, why in VAGUE_WORD_RULES:
        pattern = re.compile(rf"(?<!\w){re.escape(term)}(?!\w)", flags=re.IGNORECASE)
        for match in pattern.finditer(request_text):
            start, end = match.span()
            overlaps = any(not (end <= s or start >= e) for s, e in occupied_spans)
            if overlaps:
                continue
            occupied_spans.append((start, end))
            matches.append(
                (
                    start,
                    end,
                    VagueTerm(
                        term=term,
                        quote=request_text[start:end],
                        why=why,
                    ),
                )
            )

    matches.sort(key=lambda item: item[0])
    return [item[2] for item in matches]
