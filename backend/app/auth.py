"""Google ID token verification, server-side sessions, cookies, and CSRF checks."""

import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request, Response, status
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.db_models import User, UserSession, utcnow

SESSION_COOKIE_NAME = "br_session"
CSRF_COOKIE_NAME = "br_csrf"
CSRF_HEADER_NAME = "X-CSRF-Token"
SESSION_TTL_DAYS = 7

_VALID_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}


def hash_token(raw_token: str) -> str:
    """Return SHA-256 (or HMAC-SHA256 when SESSION_SECRET is set) hex digest of a token."""
    secret = os.getenv("SESSION_SECRET", "").strip()
    if secret:
        return hmac.new(secret.encode("utf-8"), raw_token.encode("utf-8"), hashlib.sha256).hexdigest()
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def verify_google_token_claims(credential: str) -> dict:
    """Verify a Google ID token via google-auth and validate issuer, audience, and email_verified."""
    client_id = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google sign-in is not configured on this server (missing GOOGLE_CLIENT_ID).",
        )

    try:
        claims = google_id_token.verify_oauth2_token(
            credential,
            google_requests.Request(),
            audience=client_id,
        )
    except ValueError as exc:
        msg = str(exc).lower()
        if "expired" in msg:
            detail = "Google ID token has expired. Please sign in again."
        elif "audience" in msg or "wrong recipient" in msg:
            detail = "Google ID token rejected: wrong audience for this app."
        elif "issuer" in msg:
            detail = "Google ID token rejected: invalid issuer."
        else:
            detail = "Invalid or expired Google ID token."
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=detail,
        ) from exc

    if claims.get("aud") != client_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google token audience mismatch.",
        )
    if claims.get("iss") not in _VALID_ISSUERS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google token issuer.",
        )
    if claims.get("email_verified") is not True or not claims.get("email"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account email must be verified.",
        )
    if not claims.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google token missing subject identifier.",
        )
    return claims


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _is_localhost_http(request: Request) -> bool:
    host = (request.url.hostname or "").lower()
    scheme = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
    return scheme != "https" and host in {"localhost", "127.0.0.1", "testserver"}


def set_auth_cookies(
    response: Response,
    request: Request,
    raw_session_token: str,
    csrf_token: str,
) -> None:
    """Set httpOnly session cookie and double-submit CSRF cookie."""
    secure = not _is_localhost_http(request)
    max_age = SESSION_TTL_DAYS * 24 * 3600

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_session_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        max_age=max_age,
        path="/",
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        httponly=False,
        secure=secure,
        samesite="lax",
        max_age=max_age,
        path="/",
    )


def clear_auth_cookies(response: Response, request: Request) -> None:
    """Clear auth and CSRF cookies."""
    secure = not _is_localhost_http(request)
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/", samesite="lax", secure=secure)
    response.delete_cookie(key=CSRF_COOKIE_NAME, path="/", samesite="lax", secure=secure)


def create_session_for_user(
    db: Session,
    user: User,
    user_agent: str | None = None,
) -> tuple[UserSession, str]:
    """Create a 7-day server-side session with hashed token in DB."""
    raw_token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(24)
    session_row = UserSession(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        csrf_token=csrf_token,
        expires_at=utcnow() + timedelta(days=SESSION_TTL_DAYS),
        revoked_at=None,
        user_agent=(user_agent or "")[:255] or None,
    )
    db.add(session_row)
    db.commit()
    db.refresh(session_row)
    return session_row, raw_token


def get_active_session_from_token(
    raw_token: str | None,
    db: Session,
) -> UserSession | None:
    """Look up active, non-expired, non-revoked session from raw session token."""
    if not raw_token:
        return None
    token_hash = hash_token(raw_token)
    session_row = db.scalar(select(UserSession).where(UserSession.token_hash == token_hash))
    if session_row is None:
        return None
    if session_row.revoked_at is not None:
        return None
    if _as_utc(session_row.expires_at) <= utcnow():
        return None
    return session_row


def get_active_session_from_request(
    request: Request,
    db: Session,
) -> UserSession | None:
    """Look up active, non-expired, non-revoked session from br_session cookie."""
    return get_active_session_from_token(request.cookies.get(SESSION_COOKIE_NAME), db)


def require_auth_session(
    request: Request,
    db: Session = Depends(get_db),
) -> UserSession:
    """Dependency requiring a valid, non-expired, non-revoked server session."""
    session_row = get_active_session_from_request(request, db)
    if session_row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return session_row


def require_csrf(
    request: Request,
    session_row: UserSession = Depends(require_auth_session),
) -> UserSession:
    """Verify double-submit CSRF cookie and header match the session CSRF token."""
    header_token = request.headers.get(CSRF_HEADER_NAME, "")
    cookie_token = request.cookies.get(CSRF_COOKIE_NAME, "")
    if (
        not header_token
        or not cookie_token
        or not secrets.compare_digest(header_token, session_row.csrf_token)
        or not secrets.compare_digest(cookie_token, session_row.csrf_token)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CSRF verification failed.",
        )
    return session_row


def get_current_user(
    session_row: UserSession = Depends(require_auth_session),
    db: Session = Depends(get_db),
) -> User:
    """Dependency returning the authenticated User row."""
    user = db.get(User, session_row.user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found.",
        )
    return user
