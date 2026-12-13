"""Authentication endpoints: Google Sign-In, /me, logout, logout-all, and daily demo login."""

import os
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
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
from app.db import get_db
from app.db_models import Membership, User, UserSession, Workspace, utcnow
from app.limiter import limiter

router = APIRouter(prefix="/api/auth", tags=["auth"])

DEMO_EMAIL = "demo@briefready.local"


class GoogleAuthRequest(BaseModel):
    credential: str = Field(..., min_length=10, max_length=8192)


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    avatar_url: str | None = None
    skills: list[str] = Field(default_factory=list)
    is_demo: bool = False


class AuthMeResponse(BaseModel):
    user: UserOut
    csrf_token: str


def _user_to_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        email=user.email,
        name=user.name,
        avatar_url=user.avatar_url,
        skills=list(user.skills or []),
        is_demo=bool(user.is_demo),
    )


def _is_demo_login_enabled() -> bool:
    return os.getenv("DEMO_LOGIN", "false").strip().lower() in {"1", "true", "yes", "on"}


@router.post("/google", response_model=AuthMeResponse)
@limiter.limit("15/minute")
def google_sign_in(
    request: Request,
    response: Response,
    payload: GoogleAuthRequest,
    db: Session = Depends(get_db),
) -> AuthMeResponse:
    """Verify Google ID token, upsert user, and issue a 7-day httpOnly session."""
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
    return AuthMeResponse(user=_user_to_out(user), csrf_token=session_row.csrf_token)


@router.get("/me", response_model=AuthMeResponse)
def auth_me(
    session_row: UserSession = Depends(require_auth_session),
    user: User = Depends(get_current_user),
) -> AuthMeResponse:
    """Return the authenticated user profile and current CSRF token."""
    return AuthMeResponse(user=_user_to_out(user), csrf_token=session_row.csrf_token)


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
@limiter.limit("20/minute")
def demo_sign_in(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthMeResponse:
    """Sign into a daily-reset sandbox demo workspace when DEMO_LOGIN=true."""
    if not _is_demo_login_enabled():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Demo workspace login is disabled.",
        )

    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    demo_user = db.scalar(select(User).where(User.email == DEMO_EMAIL))
    if demo_user is None:
        demo_user = User(
            email=DEMO_EMAIL,
            name="Demo Freelancer (DEMO)",
            avatar_url=None,
            google_sub=None,
            skills=["React", "FastAPI", "UI Design"],
            is_demo=True,
        )
        db.add(demo_user)
        db.commit()
        db.refresh(demo_user)

    demo_ws = db.scalar(select(Workspace).where(Workspace.is_demo.is_(True)))
    if demo_ws is None:
        demo_ws = Workspace(
            name="Demo Agency Workspace (DEMO)",
            created_by=demo_user.id,
            is_demo=True,
            demo_reset_date=today_str,
        )
        db.add(demo_ws)
        db.commit()
        db.refresh(demo_ws)
        db.add(Membership(user_id=demo_user.id, workspace_id=demo_ws.id, role="admin"))
        db.commit()
    elif demo_ws.demo_reset_date != today_str:
        # Daily sandbox reset
        demo_ws.name = "Demo Agency Workspace (DEMO)"
        demo_ws.demo_reset_date = today_str
        demo_user.skills = ["React", "FastAPI", "UI Design"]
        db.commit()

    session_row, raw_token = create_session_for_user(
        db, demo_user, user_agent=request.headers.get("user-agent")
    )
    set_auth_cookies(response, request, raw_token, session_row.csrf_token)
    return AuthMeResponse(user=_user_to_out(demo_user), csrf_token=session_row.csrf_token)
