"""FastAPI entrypoint for BriefReady."""

from contextlib import asynccontextmanager
import json
import os

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import ValidationError
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.brief import build_brief, compute_readiness
from app import db as app_db
from app.db import check_db_health, normalize_database_url
from app.db_models import Base
from app.demo_data import DEMO_BANNER, get_demo_proposal
from app.limiter import limiter
from app.llm import LLMError, call_llm
from app.models import (
    AnalyzeRequest,
    AnalyzeResponse,
    LLMProposal,
    Point,
    RecheckRequest,
    ScopeCheckProposal,
    ScopeCheckRequest,
    ScopeCheckResponse,
)
from app.prompts import build_analyze_prompt, build_recheck_prompt, build_scope_check_prompt
from app.realtime import manager
from app.routers.auth import router as auth_router, seed_demo_if_empty
from app.routers.brief_tasks import router as brief_tasks_router
from app.routers.kanban import router as kanban_router
from app.routers.metrics import router as metrics_router
from app.routers.privacy import router as privacy_router
from app.routers.workspaces import router as workspaces_router
from app.scope_guard import build_polite_reply_draft, verify_scope_items
from app.vague_words import scan_vague_terms
from app.verify import (
    build_change_log,
    ensure_standard_decisions,
    flag_scanner_disagreements,
    merge_vague_terms,
    verify_questions,
    verify_with_report,
)

load_dotenv()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Create SQLite/Postgres tables on startup when needed and seed empty demo workspace."""
    if normalize_database_url().startswith("sqlite"):
        Base.metadata.create_all(bind=app_db.engine)
    if _env_flag("FEATURE_WORKSPACE", True):
        try:
            with app_db.SessionLocal() as session:
                seed_demo_if_empty(session)
        except Exception:
            # If PostgreSQL awaits manual Alembic migration first, don't crash app boot
            pass
    try:
        yield
    finally:
        await manager.close_all()


app = FastAPI(title="BriefReady API", version="0.3.0", lifespan=lifespan)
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
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)

def _env_flag(name: str, default: bool = True) -> bool:
    """Parse boolean feature flag from environment variable."""
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() not in {"0", "false", "no", "off"}


def require_workspace_enabled() -> None:
    """Block workspace routes when FEATURE_WORKSPACE=false."""
    if not _env_flag("FEATURE_WORKSPACE", True):
        raise HTTPException(status_code=404, detail="Workspace module is disabled.")


app.include_router(auth_router)
app.include_router(workspaces_router, dependencies=[Depends(require_workspace_enabled)])
app.include_router(kanban_router, dependencies=[Depends(require_workspace_enabled)])
app.include_router(brief_tasks_router, dependencies=[Depends(require_workspace_enabled)])
app.include_router(metrics_router, dependencies=[Depends(require_workspace_enabled)])
app.include_router(privacy_router, dependencies=[Depends(require_workspace_enabled)])


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    """Attach standard privacy and security headers to every API response."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
    return response


def get_feature_flags() -> dict[str, bool]:
    """Return active enhancement feature flags (all default on except stretch flags)."""
    return {
        "FEATURE_VERIFICATION_REPORT": _env_flag("FEATURE_VERIFICATION_REPORT", True),
        "FEATURE_NEEDS_REVIEW_BADGE": _env_flag("FEATURE_NEEDS_REVIEW_BADGE", True),
        "FEATURE_LIVE_VAGUENESS_METER": _env_flag("FEATURE_LIVE_VAGUENESS_METER", True),
        "FEATURE_WHY_LABEL": _env_flag("FEATURE_WHY_LABEL", True),
        "FEATURE_READINESS_SCORE": _env_flag("FEATURE_READINESS_SCORE", True),
        "FEATURE_SCOPE_GUARD": _env_flag("FEATURE_SCOPE_GUARD", True),
        "FEATURE_EMAIL_CLEANER": _env_flag("FEATURE_EMAIL_CLEANER", True),
        "FEATURE_CLIENT_ANSWER_PAGE": _env_flag("FEATURE_CLIENT_ANSWER_PAGE", True),
        "FEATURE_MESSAGE_COMPOSER": _env_flag("FEATURE_MESSAGE_COMPOSER", True),
        "FEATURE_CHANGE_LOG": _env_flag("FEATURE_CHANGE_LOG", True),
        "FEATURE_DEMO_MODE": _env_flag("FEATURE_DEMO_MODE", True),
        "FEATURE_WORKSPACE": _env_flag("FEATURE_WORKSPACE", True),
    }


def _fallback_response(
    request_text: str,
    warning: str,
    preserved_user_points: list[Point] | None = None,
) -> AnalyzeResponse:
    """Return a safe fallback brief when the LLM is unavailable or returns invalid JSON."""
    flags = get_feature_flags()
    points = [p for p in (preserved_user_points or []) if p.source == "user_confirmed"]
    vague_terms = scan_vague_terms(request_text)
    brief_fields, checklist = build_brief(points)
    readiness = (
        compute_readiness(brief_fields, vague_terms, None)
        if flags["FEATURE_READINESS_SCORE"]
        else None
    )
    return AnalyzeResponse(
        points=points,
        vague_terms=vague_terms,
        questions=[],
        brief=brief_fields,
        checklist=checklist,
        warnings=[warning],
        verification_report=None,
        readiness=readiness,
        features=flags,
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
    previous_points: list[Point] | None = None,
) -> AnalyzeResponse:
    """Execute LLM proposal + deterministic verification + deterministic brief build."""
    flags = get_feature_flags()
    demo_mode = False
    extra_warnings: list[str] = []

    try:
        proposal = _call_and_parse_proposal(system_prompt, user_prompt)
    except LLMError as exc:
        demo_proposal = (
            get_demo_proposal(request_text)
            if flags["FEATURE_DEMO_MODE"] and not client_answers_text
            else None
        )
        if demo_proposal is None:
            return _fallback_response(
                request_text,
                f"AI analysis is currently unavailable ({exc}). Showing rule-based vague terms and an unconfirmed brief.",
                preserved_user_points=preserved_user_points,
            )
        proposal = demo_proposal
        demo_mode = True
        extra_warnings.append(DEMO_BANNER)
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

    flags = get_feature_flags()
    verified_points, warnings, report = verify_with_report(
        combined_points,
        request_text=request_text,
        client_answers_text=client_answers_text,
    )
    warnings = extra_warnings + warnings
    verified_points = ensure_standard_decisions(verified_points)
    verified_points = flag_scanner_disagreements(
        verified_points, proposal.vague_terms, request_text
    )
    if not flags["FEATURE_NEEDS_REVIEW_BADGE"]:
        verified_points = [
            p.model_copy(update={"needs_human_review": False, "review_reasons": []})
            for p in verified_points
        ]

    vague_terms = merge_vague_terms(proposal.vague_terms, request_text)
    questions = verify_questions(proposal.questions, verified_points)
    brief_fields, checklist = build_brief(verified_points)
    readiness = (
        compute_readiness(brief_fields, vague_terms, report)
        if flags["FEATURE_READINESS_SCORE"]
        else None
    )
    change_log = (
        build_change_log(previous_points or [], verified_points)
        if flags["FEATURE_CHANGE_LOG"] and previous_points
        else []
    )
    resolved_count = sum(1 for p in verified_points if p.label == "Confirmed")
    open_count = sum(1 for p in verified_points if p.label in ("Unclear", "Missing"))

    return AnalyzeResponse(
        points=verified_points,
        vague_terms=vague_terms,
        questions=questions,
        brief=brief_fields,
        checklist=checklist,
        warnings=warnings,
        verification_report=report if flags["FEATURE_VERIFICATION_REPORT"] else None,
        readiness=readiness,
        change_log=change_log,
        resolved_count=resolved_count,
        open_count=open_count,
        demo_mode=demo_mode,
        features=flags,
    )


@app.get("/health")
def health_check() -> dict[str, object]:
    """Return service health status, DB connectivity, and active feature/auth config."""
    db_ok = check_db_health()
    return {
        "status": "ok" if db_ok else "degraded",
        "db": "ok" if db_ok else "error",
        "features": get_feature_flags(),
        "google_client_id": os.getenv("GOOGLE_CLIENT_ID", "").strip(),
        "demo_login": os.getenv("DEMO_LOGIN", "false").strip().lower()
        in {"1", "true", "yes", "on"},
    }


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
        previous_points=payload.previous_points,
    )


@app.post("/api/scope-check", response_model=ScopeCheckResponse)
@limiter.limit("20/minute")
def scope_check(request: Request, payload: ScopeCheckRequest) -> ScopeCheckResponse:
    """Compare a later client message against the confirmed brief."""
    if not get_feature_flags()["FEATURE_SCOPE_GUARD"]:
        raise HTTPException(status_code=404, detail="Scope guard feature is disabled.")

    system_prompt, user_prompt = build_scope_check_prompt(
        payload.change_request_text,
        payload.request_text,
        payload.client_answers_text,
        payload.confirmed_brief,
    )

    proposal_items = []
    warnings: list[str] = []
    try:
        for _attempt in range(2):
            raw_text = call_llm(system_prompt, user_prompt)
            try:
                parsed = json.loads(raw_text)
                proposal = ScopeCheckProposal.model_validate(parsed)
                proposal_items = proposal.items
                break
            except (json.JSONDecodeError, ValidationError, TypeError):
                proposal_items = []
        else:
            warnings.append("AI returned an invalid format twice; showing items for manual review.")
    except LLMError as exc:
        warnings.append(f"AI scope check unavailable ({exc}); flagged message for manual review.")

    verified_items, verify_warnings = verify_scope_items(
        proposal_items,
        change_request_text=payload.change_request_text,
        request_text=payload.request_text,
        client_answers_text=payload.client_answers_text,
        confirmed_brief=payload.confirmed_brief,
    )
    warnings.extend(verify_warnings)
    reply_draft = build_polite_reply_draft(verified_items)

    return ScopeCheckResponse(
        items=verified_items,
        reply_draft=reply_draft,
        warnings=warnings,
    )
