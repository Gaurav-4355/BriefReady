"""Tests for Task 1: SQLAlchemy models, Alembic migrations, Google sign-in, sessions, cookies, CSRF, and demo login."""

from datetime import timedelta
import os
import subprocess
import sys

from fastapi.testclient import TestClient
from sqlalchemy import select

from app import auth, db
from app.db_models import UserSession, Workspace, utcnow
from app.main import app


def test_google_auth_valid_token_creates_hashed_session_and_cookies(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")

    def fake_verify(token, req, audience=None):
        assert audience == "test-client-id.apps.googleusercontent.com"
        return {
            "sub": "google-sub-123",
            "email": "Alice@Example.com",
            "email_verified": True,
            "name": "Alice Freelancer",
            "picture": "https://example.com/avatar.png",
            "iss": "https://accounts.google.com",
            "aud": "test-client-id.apps.googleusercontent.com",
        }

    monkeypatch.setattr(auth.google_id_token, "verify_oauth2_token", fake_verify)

    client = TestClient(app)
    res = client.post("/api/auth/google", json={"credential": "valid-fake-id-token"})
    assert res.status_code == 200
    body = res.json()
    assert body["user"]["email"] == "alice@example.com"
    assert body["csrf_token"]

    # Check cookie flags (HttpOnly on br_session, SameSite=lax)
    set_cookie_headers = res.headers.get_list("set-cookie")
    session_cookie_hdr = [h for h in set_cookie_headers if h.startswith("br_session=")][0]
    assert "HttpOnly" in session_cookie_hdr
    assert "SameSite=lax" in session_cookie_hdr or "samesite=lax" in session_cookie_hdr.lower()

    raw_cookie = res.cookies.get("br_session")
    assert raw_cookie
    with db.SessionLocal() as session:
        rows = session.scalars(select(UserSession)).all()
        assert len(rows) == 1
        assert rows[0].token_hash != raw_cookie
        assert rows[0].token_hash == auth.hash_token(raw_cookie)

    me_res = client.get("/api/auth/me")
    assert me_res.status_code == 200
    assert me_res.json()["user"]["email"] == "alice@example.com"


def test_google_auth_rejects_wrong_audience_expired_unverified_and_bad_issuer(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "expected-client-id")
    client = TestClient(app)

    # 1. Wrong audience
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": "s1",
            "email": "a@b.com",
            "email_verified": True,
            "iss": "https://accounts.google.com",
            "aud": "other-client-id",
        },
    )
    assert client.post("/api/auth/google", json={"credential": "x" * 20}).status_code == 401

    # 2. Expired / invalid token
    def raise_expired(t, r, audience=None):
        raise ValueError("Token expired")

    monkeypatch.setattr(auth.google_id_token, "verify_oauth2_token", raise_expired)
    assert client.post("/api/auth/google", json={"credential": "x" * 20}).status_code == 401

    # 3. Unverified email
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": "s1",
            "email": "a@b.com",
            "email_verified": False,
            "iss": "https://accounts.google.com",
            "aud": "expected-client-id",
        },
    )
    assert client.post("/api/auth/google", json={"credential": "x" * 20}).status_code == 401

    # 4. Wrong issuer
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": "s1",
            "email": "a@b.com",
            "email_verified": True,
            "iss": "https://evil.example.com",
            "aud": "expected-client-id",
        },
    )
    assert client.post("/api/auth/google", json={"credential": "x" * 20}).status_code == 401


def test_session_expiry_logout_logout_all_and_csrf_protection(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cid")
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": "sub-1",
            "email": "dev@example.com",
            "email_verified": True,
            "name": "Dev",
            "iss": "https://accounts.google.com",
            "aud": "cid",
        },
    )

    c1 = TestClient(app)
    r1 = c1.post("/api/auth/google", json={"credential": "tok" * 10})
    csrf1 = r1.json()["csrf_token"]

    c2 = TestClient(app)
    r2 = c2.post("/api/auth/google", json={"credential": "tok" * 10})
    csrf2 = r2.json()["csrf_token"]

    # CSRF missing -> 403
    assert c1.post("/api/auth/logout").status_code == 403
    assert c1.post("/api/auth/logout", headers={"X-CSRF-Token": "wrong"}).status_code == 403

    # Valid logout revokes c1 only
    assert c1.post("/api/auth/logout", headers={"X-CSRF-Token": csrf1}).status_code == 200
    assert c1.get("/api/auth/me").status_code == 401
    assert c2.get("/api/auth/me").status_code == 200

    # Logout-all revokes c2 too
    assert c2.post("/api/auth/logout-all", headers={"X-CSRF-Token": csrf2}).status_code == 200
    assert c2.get("/api/auth/me").status_code == 401

    # Expired session is rejected
    c3 = TestClient(app)
    c3.post("/api/auth/google", json={"credential": "tok" * 10})
    with db.SessionLocal() as session:
        sess = session.scalars(select(UserSession).where(UserSession.revoked_at.is_(None))).first()
        sess.expires_at = utcnow() - timedelta(minutes=1)
        session.commit()
    assert c3.get("/api/auth/me").status_code == 401


def test_https_sets_secure_cookie_flag(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cid")
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": "sub-https",
            "email": "sec@example.com",
            "email_verified": True,
            "iss": "https://accounts.google.com",
            "aud": "cid",
        },
    )
    client = TestClient(app)
    res = client.post(
        "/api/auth/google",
        json={"credential": "tok" * 10},
        headers={"x-forwarded-proto": "https"},
    )
    assert res.status_code == 200
    session_hdr = [h for h in res.headers.get_list("set-cookie") if h.startswith("br_session=")][0]
    assert "Secure" in session_hdr or "secure" in session_hdr.lower()


def test_demo_login_flag_and_daily_sandbox_workspace(monkeypatch):
    client = TestClient(app)
    monkeypatch.setenv("DEMO_LOGIN", "false")
    assert client.post("/api/auth/demo").status_code == 404

    monkeypatch.setenv("DEMO_LOGIN", "true")
    res = client.post("/api/auth/demo")
    assert res.status_code == 200
    assert res.json()["user"]["is_demo"] is True

    with db.SessionLocal() as session:
        ws = session.scalar(select(Workspace).where(Workspace.is_demo.is_(True)))
        assert ws is not None
        assert "DEMO" in ws.name


def test_alembic_upgrade_head_runs_cleanly(tmp_path):
    db_file = tmp_path / "alembic_test.db"
    env = dict(os.environ)
    env["DATABASE_URL"] = f"sqlite:///{db_file.as_posix()}"
    proc = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=os.path.dirname(os.path.dirname(__file__)),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
