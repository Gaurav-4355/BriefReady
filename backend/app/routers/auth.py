"""Authentication endpoints: config, Google Sign-In, /me, logout, logout-all, and Admin/Member demo login."""

import os
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import Body, APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.auth import (
    clear_auth_cookies,
    create_session_for_user,
    get_current_user,
    require_auth_session,
    require_csrf,
    set_auth_cookies,
    verify_google_token_claims,
)
from app.db import check_db_health, get_db
from app.db_models import (
    Membership,
    Project,
    Task,
    User,
    UserSession,
    Workspace,
    utcnow,
)
from app.limiter import limiter

router = APIRouter(prefix="/api/auth", tags=["auth"])

DEMO_ADMIN_EMAIL = "demo@briefready.local"
DEMO_MEMBER_EMAIL = "demo-member@briefready.local"


class GoogleAuthRequest(BaseModel):
    credential: str = Field(..., min_length=10, max_length=8192)


class DemoLoginRequest(BaseModel):
    role: Literal["admin", "member"] = "admin"


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    avatar_url: str | None = None
    skills: list[str] = Field(default_factory=list)
    is_demo: bool = False
    demo_role: Literal["admin", "member"] | None = None


class AuthMeResponse(BaseModel):
    user: UserOut
    csrf_token: str


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _is_demo_login_enabled() -> bool:
    return _env_bool("DEMO_LOGIN", False)


def _is_workspace_enabled() -> bool:
    return _env_bool("FEATURE_WORKSPACE", True)


def _is_debug_setup_enabled() -> bool:
    return _env_bool("DEBUG_SETUP", False)


def _user_to_out(user: User, db: Session | None = None) -> UserOut:
    demo_role: Literal["admin", "member"] | None = None
    if user.is_demo and db is not None:
        demo_ws = db.scalar(select(Workspace).where(Workspace.is_demo.is_(True)))
        if demo_ws is not None:
            m = db.scalar(
                select(Membership).where(
                    Membership.workspace_id == demo_ws.id,
                    Membership.user_id == user.id,
                )
            )
            if m is not None and m.role in ("admin", "member"):
                demo_role = m.role  # type: ignore[assignment]
    return UserOut(
        id=user.id,
        email=user.email,
        name=user.name,
        avatar_url=user.avatar_url,
        skills=list(user.skills or []),
        is_demo=bool(user.is_demo),
        demo_role=demo_role,
    )


def _seed_demo_sandbox(db: Session, today_str: str) -> tuple[User, User, Workspace]:
    """Ensure the daily-reset demo workspace with Admin + Member accounts and sample board exists."""
    demo_admin = db.scalar(select(User).where(User.email == DEMO_ADMIN_EMAIL))
    if demo_admin is None:
        demo_admin = User(
            email=DEMO_ADMIN_EMAIL,
            name="Demo Admin (DEMO)",
            avatar_url=None,
            google_sub=None,
            skills=["Architecture", "FastAPI", "Product"],
            is_demo=True,
        )
        db.add(demo_admin)
        db.commit()
        db.refresh(demo_admin)

    demo_member = db.scalar(select(User).where(User.email == DEMO_MEMBER_EMAIL))
    if demo_member is None:
        demo_member = User(
            email=DEMO_MEMBER_EMAIL,
            name="Demo Member (DEMO)",
            avatar_url=None,
            google_sub=None,
            skills=["React", "CSS", "QA"],
            is_demo=True,
        )
        db.add(demo_member)
        db.commit()
        db.refresh(demo_member)

    demo_ws = db.scalar(select(Workspace).where(Workspace.is_demo.is_(True)))
    needs_seed = False
    if demo_ws is None:
        demo_ws = Workspace(
            name="Demo Agency Workspace (DEMO)",
            created_by=demo_admin.id,
            is_demo=True,
            demo_reset_date=today_str,
        )
        db.add(demo_ws)
        db.commit()
        db.refresh(demo_ws)
        needs_seed = True
    elif demo_ws.demo_reset_date != today_str:
        # Daily reset: rebuild clean demo projects & reset demo memberships
        for old_proj in db.scalars(select(Project).where(Project.workspace_id == demo_ws.id)).all():
            db.delete(old_proj)
        demo_ws.name = "Demo Agency Workspace (DEMO)"
        demo_ws.demo_reset_date = today_str
        demo_admin.skills = ["Architecture", "FastAPI", "Product"]
        demo_member.skills = ["React", "CSS", "QA"]
        db.commit()
        needs_seed = True

    # Ensure both demo memberships exist with strict roles
    admin_mem = db.scalar(
        select(Membership).where(
            Membership.workspace_id == demo_ws.id, Membership.user_id == demo_admin.id
        )
    )
    if admin_mem is None:
        db.add(Membership(user_id=demo_admin.id, workspace_id=demo_ws.id, role="admin"))
    else:
        admin_mem.role = "admin"

    member_mem = db.scalar(
        select(Membership).where(
            Membership.workspace_id == demo_ws.id, Membership.user_id == demo_member.id
        )
    )
    if member_mem is None:
        db.add(Membership(user_id=demo_member.id, workspace_id=demo_ws.id, role="member"))
    else:
        member_mem.role = "member"
    db.commit()

    has_proj = db.scalar(select(Project).where(Project.workspace_id == demo_ws.id))
    if needs_seed or has_proj is None:
        sample_snapshot = {
            "request_text": "We need a 5-page React website for our clinic launch with online booking by May 20.",
            "client_answers_text": "",
            "points": [
                {
                    "id": "demo-pt-1",
                    "label": "Confirmed",
                    "category": "deliverable",
                    "point": "5-page React website for clinic launch",
                    "quote": "5-page React website for our clinic launch",
                    "source": "request",
                    "note": "Verified from demo request.",
                },
                {
                    "id": "demo-pt-2",
                    "label": "Unclear",
                    "category": "budget",
                    "point": "Budget has not been confirmed yet",
                    "quote": None,
                    "source": "request",
                    "note": "Clarify before final sign-off.",
                },
            ],
            "questions": [
                {
                    "id": "demo-q-1",
                    "priority": 1,
                    "point_id": "demo-pt-2",
                    "text": "What budget range is approved for this clinic launch?",
                    "choices": ["$1,500–$3,000", "$3,000–$5,000"],
                }
            ],
            "brief": [],
        }
        proj = Project(
            workspace_id=demo_ws.id,
            name="Clinic Launch Website (DEMO)",
            description="Seeded demo board showing Admin vs Member permissions",
            brief_snapshot=sample_snapshot,
            consent_stored_text=True,
            created_by=demo_admin.id,
        )
        db.add(proj)
        db.flush()

        now = utcnow()
        db.add_all(
            [
                Task(
                    project_id=proj.id,
                    title="Build 5-page React layout",
                    description="Responsive clinic marketing pages using pastel tokens.",
                    status="In Progress",
                    position=1024.0,
                    assignee_id=demo_member.id,
                    created_by=demo_admin.id,
                    priority="high",
                    due_date=now + timedelta(days=2),
                    labels=["frontend", "react"],
                    weight=3,
                    source_point_id="demo-pt-1",
                    source_quote="5-page React website for our clinic launch",
                    approval_status="approved",
                    approved_by=demo_admin.id,
                    approved_at=now,
                ),
                Task(
                    project_id=proj.id,
                    title="Set up production booking API",
                    description="Backend endpoint + Postgres persistence for appointments.",
                    status="To Do",
                    position=1024.0,
                    assignee_id=demo_admin.id,
                    created_by=demo_admin.id,
                    priority="medium",
                    due_date=now + timedelta(days=5),
                    labels=["backend"],
                    weight=2,
                    approval_status="approved",
                    approved_by=demo_admin.id,
                    approved_at=now,
                ),
                Task(
                    project_id=proj.id,
                    title="Deliver responsive hero section",
                    description="Completed sample task for recorded contribution metrics.",
                    status="Done",
                    position=1024.0,
                    assignee_id=demo_member.id,
                    created_by=demo_admin.id,
                    priority="medium",
                    due_date=now + timedelta(days=1),
                    labels=["frontend"],
                    weight=2,
                    approval_status="approved",
                    approved_by=demo_admin.id,
                    approved_at=now,
                    created_at=now - timedelta(hours=16),
                    completed_at=now - timedelta(hours=2),
                ),
                Task(
                    project_id=proj.id,
                    title="Clarify: Client budget range",
                    description="What budget range is approved for this clinic launch?",
                    status="Waiting for client",
                    position=1024.0,
                    assignee_id=None,
                    created_by=demo_admin.id,
                    priority="high",
                    labels=["client-reply"],
                    weight=1,
                    source_point_id="demo-pt-2",
                    linked_question_id="demo-q-1",
                    approval_status="approved",
                    approved_by=demo_admin.id,
                    approved_at=now,
                ),
                Task(
                    project_id=proj.id,
                    title="Configure online booking confirmation",
                    description="Deliver verified requirement: online booking for clinic launch.",
                    status="To Do",
                    position=2048.0,
                    assignee_id=None,
                    created_by=demo_admin.id,
                    priority="high",
                    weight=2,
                    source_point_id="demo-pt-1",
                    source_quote="5-page React website for our clinic launch",
                    approval_status="pending_approval",
                ),
            ]
        )
        db.commit()

    return demo_admin, demo_member, demo_ws


def seed_demo_if_empty(db: Session) -> bool:
    """Seed the sandbox demo workspace on startup when the database has no workspaces yet."""
    existing = db.scalar(select(Workspace.id).limit(1))
    if existing is not None:
        return False
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    _seed_demo_sandbox(db, today_str)
    return True


@router.get("/config")
def auth_config() -> dict[str, object]:
    """Single source of truth for public auth & workspace runtime configuration."""
    return {
        "google_client_id": os.getenv("GOOGLE_CLIENT_ID", "").strip(),
        "demo_login_enabled": _is_demo_login_enabled(),
        "workspace_enabled": _is_workspace_enabled(),
        "debug_setup": _is_debug_setup_enabled(),
    }


@router.get("/setup-status")
def setup_status(request: Request) -> dict[str, object]:
    """Dev-only diagnostic checks (never exposes secret values; 404 in prod unless DEBUG_SETUP=true)."""
    if not _is_debug_setup_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not available in production.")
    return {
        "client_id_configured": bool(os.getenv("GOOGLE_CLIENT_ID", "").strip()),
        "backend_reachable": True,
        "database_reachable": check_db_health(),
        "cookie_echoed": bool(
            request.cookies.get("br_cookie_probe") or request.cookies.get("br_session")
        ),
        "workspace_enabled": _is_workspace_enabled(),
        "demo_login_enabled": _is_demo_login_enabled(),
    }


@router.post("/google", response_model=AuthMeResponse)
@limiter.limit("15/minute")
def google_sign_in(
    request: Request,
    response: Response,
    payload: GoogleAuthRequest,
    db: Session = Depends(get_db),
) -> AuthMeResponse:
    """Verify Google ID token, upsert user, and issue a 7-day httpOnly session."""
    if not _is_workspace_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace module is disabled.")

    claims = verify_google_token_claims(payload.credential)
    sub = str(claims["sub"])
    email = str(claims["email"]).strip().lower()
    name = str(claims.get("name") or email.split("@")[0])[:200]
    avatar_url = str(claims.get("picture") or "") or None

    user = db.scalar(select(User).where(User.google_sub == sub))
    if user is None:
        user = db.scalar(select(User).where(User.email == email))

    if user is None:
        user = User(
            email=email,
            name=name,
            avatar_url=avatar_url,
            google_sub=sub,
            skills=[],
            is_demo=False,
        )
        db.add(user)
    else:
        user.google_sub = sub
        user.email = email
        user.name = name
        if avatar_url:
            user.avatar_url = avatar_url

    db.commit()
    db.refresh(user)

    session_row, raw_token = create_session_for_user(
        db, user, user_agent=request.headers.get("user-agent")
    )
    set_auth_cookies(response, request, raw_token, session_row.csrf_token)
    return AuthMeResponse(user=_user_to_out(user, db), csrf_token=session_row.csrf_token)


@router.get("/me", response_model=AuthMeResponse)
def auth_me(
    session_row: UserSession = Depends(require_auth_session),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuthMeResponse:
    """Return the authenticated user profile and current CSRF token."""
    return AuthMeResponse(user=_user_to_out(user, db), csrf_token=session_row.csrf_token)


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    session_row: UserSession = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Revoke the current server-side session and clear cookies."""
    session_row.revoked_at = utcnow()
    db.commit()
    clear_auth_cookies(response, request)
    return {"status": "logged_out"}


@router.post("/logout-all")
def logout_all(
    request: Request,
    response: Response,
    session_row: UserSession = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Revoke all active sessions for the current user and clear cookies."""
    db.execute(
        update(UserSession)
        .where(UserSession.user_id == session_row.user_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    db.commit()
    clear_auth_cookies(response, request)
    return {"status": "logged_out_all"}


@router.post("/demo", response_model=AuthMeResponse)
@limiter.limit("30/minute")
def demo_sign_in(
    request: Request,
    response: Response,
    payload: DemoLoginRequest | None = Body(default=None),
    db: Session = Depends(get_db),
) -> AuthMeResponse:
    """Sign into the daily-reset demo workspace as Admin or Member when DEMO_LOGIN=true."""
    if not _is_demo_login_enabled() or not _is_workspace_enabled():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Demo workspace login is disabled.",
        )

    requested_role = payload.role if payload is not None else "admin"
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    demo_admin, demo_member, _ = _seed_demo_sandbox(db, today_str)
    target_user = demo_member if requested_role == "member" else demo_admin

    session_row, raw_token = create_session_for_user(
        db, target_user, user_agent=request.headers.get("user-agent")
    )
    set_auth_cookies(response, request, raw_token, session_row.csrf_token)
    return AuthMeResponse(user=_user_to_out(target_user, db), csrf_token=session_row.csrf_token)
