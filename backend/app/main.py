"""FastAPI entrypoint for BriefReady."""

import json
import os

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import ValidationError
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.brief import build_brief
from app.llm import LLMError, call_llm
from app.models import AnalyzeRequest, AnalyzeResponse, LLMProposal, Point, RecheckRequest
from app.prompts import build_analyze_prompt, build_recheck_prompt
from app.vague_words import scan_vague_terms
from app.verify import (
    ensure_standard_decisions,
    merge_vague_terms,
    verify_points,
    verify_questions,
)

load_dotenv()

limiter = Limiter(key_func=get_remote_address)

app = FastAPI(title="BriefReady API", version="0.2.0")
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

raw_origins = os.getenv("FRONTEND_URL", "http://localhost:5173")
allowed_origins = [
    origin.strip().rstrip("/")
    for origin in raw_origins.split(",")
    if origin.strip().rstrip("/")
]
# Allow both localhost and 127.0.0.1 during local dev so neither origin triggers CORS blocks.
if "http://localhost:5173" in allowed_origins and "http://127.0.0.1:5173" not in allowed_origins:
    allowed_origins.append("http://127.0.0.1:5173")
if "http://127.0.0.1:5173" in allowed_origins and "http://localhost:5173" not in allowed_origins:
    allowed_origins.append("http://localhost:5173")

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


def _fallback_response(
    request_text: str,
    warning: str,
    preserved_user_points: list[Point] | None = None,
) -> AnalyzeResponse:
    """Return a safe fallback brief when the LLM is unavailable or returns invalid JSON."""
    points = [p for p in (preserved_user_points or []) if p.source == "user_confirmed"]
    brief_fields, checklist = build_brief(points)
    return AnalyzeResponse(
        points=points,
        vague_terms=scan_vague_terms(request_text),
        questions=[],
        brief=brief_fields,
        checklist=checklist,
        warnings=[warning],
    )


def _call_and_parse_proposal(system_prompt: str, user_prompt: str) -> LLMProposal:
    """Call the LLM and validate JSON output, retrying once on invalid JSON/schema."""
    last_error: Exception | None = None
    for _attempt in range(2):
        raw_text = call_llm(system_prompt, user_prompt)
        try:
            parsed = json.loads(raw_text)
            return LLMProposal.model_validate(parsed)
        except (json.JSONDecodeError, ValidationError, TypeError) as exc:
            last_error = exc
    raise ValueError("AI response was invalid JSON after retry.") from last_error


def _run_pipeline(
    system_prompt: str,
    user_prompt: str,
    request_text: str,
    client_answers_text: str | None = None,
    preserved_user_points: list[Point] | None = None,
) -> AnalyzeResponse:
    """Execute LLM proposal + deterministic verification + deterministic brief build."""
    try:
        proposal = _call_and_parse_proposal(system_prompt, user_prompt)
    except LLMError as exc:
        return _fallback_response(
            request_text,
            f"AI analysis is currently unavailable ({exc}). Showing rule-based vague terms and an unconfirmed brief.",
            preserved_user_points=preserved_user_points,
        )
    except ValueError:
        return _fallback_response(
            request_text,
            "AI returned an unreadable format twice. Showing rule-based vague terms and an unconfirmed brief.",
            preserved_user_points=preserved_user_points,
        )

    combined_points = list(proposal.points)
    if preserved_user_points:
        user_by_id = {
            p.id: p for p in preserved_user_points if p.source == "user_confirmed"
        }
        replaced_ids: set[str] = set()
        merged_points: list[Point] = []
        for point in combined_points:
            if point.id in user_by_id:
                merged_points.append(user_by_id[point.id])
                replaced_ids.add(point.id)
            else:
                merged_points.append(point)
        for pid, user_point in user_by_id.items():
            if pid not in replaced_ids:
                merged_points.append(user_point)
        combined_points = merged_points

    verified_points, warnings = verify_points(
        combined_points,
        request_text=request_text,
        client_answers_text=client_answers_text,
    )
    verified_points = ensure_standard_decisions(verified_points)
    vague_terms = merge_vague_terms(proposal.vague_terms, request_text)
    questions = verify_questions(proposal.questions, verified_points)
    brief_fields, checklist = build_brief(verified_points)

    return AnalyzeResponse(
        points=verified_points,
        vague_terms=vague_terms,
        questions=questions,
        brief=brief_fields,
        checklist=checklist,
        warnings=warnings,
    )


@app.get("/health")
def health_check() -> dict[str, str]:
    """Return service health status."""
    return {"status": "ok"}


@app.post("/api/analyze", response_model=AnalyzeResponse)
@limiter.limit("20/minute")
def analyze_request(request: Request, payload: AnalyzeRequest) -> AnalyzeResponse:
    """Analyze a client request into verified points, questions, brief, and checklist."""
    system_prompt, user_prompt = build_analyze_prompt(payload.request_text)
    return _run_pipeline(system_prompt, user_prompt, request_text=payload.request_text)


@app.post("/api/recheck", response_model=AnalyzeResponse)
@limiter.limit("20/minute")
def recheck_request(request: Request, payload: RecheckRequest) -> AnalyzeResponse:
    """Re-verify project points with pasted client answers."""
    system_prompt, user_prompt = build_recheck_prompt(
        payload.request_text,
        payload.client_answers_text,
        payload.previous_points,
    )
    user_confirmed = [p for p in payload.previous_points if p.source == "user_confirmed"]
    return _run_pipeline(
        system_prompt,
        user_prompt,
        request_text=payload.request_text,
        client_answers_text=payload.client_answers_text,
        preserved_user_points=user_confirmed,
    )
