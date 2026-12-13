"""Deterministic Demo Mode proposals for built-in sample requests.

Used ONLY when FEATURE_DEMO_MODE is enabled and the live LLM key is missing or
all providers fail, so reviewers can still test the full verification pipeline.
"""

from app.models import LLMProposal
from app.verify import normalise

DEMO_BANNER = "Demo mode: sample analysis, not live AI"

_SAMPLE_PROPOSALS: dict[str, dict] = {
    "build a modern website quickly.": {
        "points": [
            {
                "id": "p1",
                "label": "Confirmed",
                "category": "deliverable",
                "point": "Website build",
                "quote": "website",
                "source": "request",
                "note": "Explicitly requested deliverable.",
                "unverified": False,
            },
            {
                "id": "p2",
                "label": "Unclear",
                "category": "style",
                "point": 'Visual style described as "modern"',
                "quote": "modern",
                "source": "request",
                "note": "Subjective aesthetic needing visual examples.",
                "unverified": False,
            },
            {
                "id": "p3",
                "label": "Unclear",
                "category": "date",
                "point": 'Timeline described as "quickly"',
                "quote": "quickly",
                "source": "request",
                "note": "No calendar launch date provided.",
                "unverified": False,
            },
        ],
        "vague_terms": [
            {"term": "modern", "quote": "modern", "why": "Visual style is subjective."},
            {"term": "quickly", "quote": "quickly", "why": "No concrete deadline given."},
        ],
        "questions": [
            {
                "id": "q1",
                "priority": 1,
                "point_id": "std-budget",
                "text": "What budget range are you targeting for this website?",
                "choices": ["Under $1,500", "$1,500-$3,500", "$3,500-$7,000"],
            },
            {
                "id": "q2",
                "priority": 1,
                "point_id": "std-constraint",
                "text": "How many pages or sections do you need?",
                "choices": ["1 landing page", "3-5 pages", "6+ pages"],
            },
            {
                "id": "q3",
                "priority": 2,
                "point_id": "p3",
                "text": "What exact launch date are you aiming for?",
                "choices": ["In 2 weeks", "In 1 month", "Specific date"],
            },
            {
                "id": "q4",
                "priority": 3,
                "point_id": "p2",
                "text": "Which 2-3 sites feel 'modern' to you?",
                "choices": ["Minimal & light", "Bold & colourful", "Editorial"],
            },
        ],
    },
    "we need a 5-page marketing website for our dental clinic (home, about, services, pricing, contact). include an online appointment booking form and google maps embed. style should match our teal-and-white brand palette (#14b8a6). our team will provide all copy and photos by may 1. launch deadline is may 20. budget is $3,500. definition of done: deployed to vercel with lighthouse mobile score above 90.": {
        "points": [
            {
                "id": "p1",
                "label": "Confirmed",
                "category": "deliverable",
                "point": "Marketing website for dental clinic",
                "quote": "marketing website for our dental clinic",
                "source": "request",
                "note": "Clear core deliverable.",
                "unverified": False,
            },
            {
                "id": "p2",
                "label": "Confirmed",
                "category": "constraint",
                "point": "5-page scope (Home, About, Services, Pricing, Contact)",
                "quote": "5-page marketing website for our dental clinic (Home, About, Services, Pricing, Contact)",
                "source": "request",
                "note": "Exact page list stated.",
                "unverified": False,
            },
            {
                "id": "p3",
                "label": "Confirmed",
                "category": "feature",
                "point": "Online appointment booking form and Google Maps embed",
                "quote": "online appointment booking form and Google Maps embed",
                "source": "request",
                "note": "Explicit features.",
                "unverified": False,
            },
            {
                "id": "p4",
                "label": "Confirmed",
                "category": "style",
                "point": "Teal-and-white brand palette (#14B8A6)",
                "quote": "teal-and-white brand palette (#14B8A6)",
                "source": "request",
                "note": "Brand palette specified.",
                "unverified": False,
            },
            {
                "id": "p5",
                "label": "Confirmed",
                "category": "content",
                "point": "Client team provides all copy and photos by May 1",
                "quote": "Our team will provide all copy and photos by May 1",
                "source": "request",
                "note": "Content ownership clear.",
                "unverified": False,
            },
            {
                "id": "p6",
                "label": "Confirmed",
                "category": "date",
                "point": "Launch deadline May 20",
                "quote": "Launch deadline is May 20",
                "source": "request",
                "note": "Explicit launch date.",
                "unverified": False,
            },
            {
                "id": "p7",
                "label": "Confirmed",
                "category": "budget",
                "point": "Budget $3,500",
                "quote": "Budget is $3,500",
                "source": "request",
                "note": "Explicit budget.",
                "unverified": False,
            },
            {
                "id": "p8",
                "label": "Confirmed",
                "category": "done_definition",
                "point": "Deployed to Vercel with Lighthouse mobile score above 90",
                "quote": "deployed to Vercel with Lighthouse mobile score above 90",
                "source": "request",
                "note": "Clear acceptance criteria.",
                "unverified": False,
            },
        ],
        "vague_terms": [],
        "questions": [
            {
                "id": "q1",
                "priority": 3,
                "point_id": "std-responsibility",
                "text": "Who will manage post-launch domain and Vercel account ownership?",
                "choices": ["Client owns Vercel account", "Freelancer sets up & transfers"],
            }
        ],
    },
    "bhai ek simple ecommerce app chahiye next friday tak, clean ui rakhna, upi payment aur whatsapp order button dal dena. budget around 25k inr hai, product photos hum bhej denge.": {
        "points": [
            {
                "id": "p1",
                "label": "Confirmed",
                "category": "deliverable",
                "point": "Ecommerce app",
                "quote": "ecommerce app",
                "source": "request",
                "note": "Core deliverable in Hinglish.",
                "unverified": False,
            },
            {
                "id": "p2",
                "label": "Confirmed",
                "category": "feature",
                "point": "UPI payment and WhatsApp order button",
                "quote": "UPI payment aur WhatsApp order button",
                "source": "request",
                "note": "Explicit features.",
                "unverified": False,
            },
            {
                "id": "p3",
                "label": "Confirmed",
                "category": "budget",
                "point": "Budget around 25k INR",
                "quote": "Budget around 25k INR",
                "source": "request",
                "note": "Approximate budget stated.",
                "unverified": False,
            },
            {
                "id": "p4",
                "label": "Confirmed",
                "category": "content",
                "point": "Client will send product photos",
                "quote": "product photos hum bhej denge",
                "source": "request",
                "note": "Photo owner stated.",
                "unverified": False,
            },
            {
                "id": "p5",
                "label": "Unclear",
                "category": "style",
                "point": "Simple and clean UI",
                "quote": "clean UI",
                "source": "request",
                "note": "Subjective UI wording.",
                "unverified": False,
            },
            {
                "id": "p6",
                "label": "Unclear",
                "category": "date",
                "point": "Next Friday deadline",
                "quote": "next Friday",
                "source": "request",
                "note": "Relative date without calendar confirmation.",
                "unverified": False,
            },
        ],
        "vague_terms": [
            {"term": "simple", "quote": "simple", "why": "Number of screens and products is unclear."},
            {"term": "clean", "quote": "clean", "why": "Visual direction needs reference examples."},
        ],
        "questions": [
            {
                "id": "q1",
                "priority": 1,
                "point_id": "std-constraint",
                "text": "How many products and categories will launch in v1?",
                "choices": ["Up to 20 products", "20-100 products", "100+ products"],
            },
            {
                "id": "q2",
                "priority": 2,
                "point_id": "p6",
                "text": "Which exact calendar date do you mean by next Friday?",
                "choices": ["This upcoming Friday", "Friday next week"],
            },
        ],
    },
}


def get_demo_proposal(request_text: str) -> LLMProposal | None:
    """Return a validated demo proposal ONLY when request_text matches a built-in sample."""
    raw = _SAMPLE_PROPOSALS.get(normalise(request_text))
    if not raw:
        return None
    return LLMProposal.model_validate(raw)
