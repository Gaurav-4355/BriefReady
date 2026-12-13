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


def test_auth_config_missing_client_id_coop_header_and_feature_workspace(monkeypatch):
    client = TestClient(app)
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.setenv("DEMO_LOGIN", "true")
    monkeypatch.setenv("FEATURE_WORKSPACE", "true")
    monkeypatch.setenv("DEBUG_SETUP", "true")

    cfg = client.get("/api/auth/config")
    assert cfg.status_code == 200
    assert cfg.headers.get("cross-origin-opener-policy") == "same-origin-allow-popups"
    body = cfg.json()
    assert body["google_client_id"] == ""
    assert body["demo_login_enabled"] is True
    assert body["workspace_enabled"] is True
    assert body["debug_setup"] is True

    missing_res = client.post("/api/auth/google", json={"credential": "some-valid-length-token"})
    assert missing_res.status_code == 503
    assert "GOOGLE_CLIENT_ID" in missing_res.json()["detail"]

    setup_res = client.get("/api/auth/setup-status", cookies={"br_cookie_probe": "1"})
    assert setup_res.status_code == 200
    assert setup_res.json()["client_id_configured"] is False
    assert setup_res.json()["cookie_echoed"] is True

    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("DEBUG_SETUP", "false")
    assert client.get("/api/auth/setup-status").status_code == 404

    # FEATURE_WORKSPACE=false blocks workspace routes while keeping anonymous /api/analyze alive
    monkeypatch.setenv("FEATURE_WORKSPACE", "false")
    assert client.get("/api/workspaces").status_code == 404
    analyze_res = client.post("/api/analyze", json={"request_text": "Build a modern website quickly."})
    assert analyze_res.status_code == 200


def test_demo_admin_and_demo_member_dual_sessions_and_server_rbac(monkeypatch):
    monkeypatch.setenv("DEMO_LOGIN", "true")
    monkeypatch.setenv("FEATURE_WORKSPACE", "true")

    admin_client = TestClient(app)
    admin_res = admin_client.post("/api/auth/demo", json={"role": "admin"})
    assert admin_res.status_code == 200
    admin_csrf = admin_res.json()["csrf_token"]
    assert admin_res.json()["user"]["demo_role"] == "admin"

    member_client = TestClient(app)
    member_res = member_client.post("/api/auth/demo", json={"role": "member"})
    assert member_res.status_code == 200
    member_csrf = member_res.json()["csrf_token"]
    assert member_res.json()["user"]["demo_role"] == "member"
    assert member_res.json()["user"]["id"] != admin_res.json()["user"]["id"]

    # Both share the exact same seeded demo workspace
    admin_ws = admin_client.get("/api/workspaces").json()
    member_ws = member_client.get("/api/workspaces").json()
    assert len(admin_ws) == 1 and len(member_ws) == 1
    assert admin_ws[0]["id"] == member_ws[0]["id"]
    assert admin_ws[0]["my_role"] == "admin"
    assert member_ws[0]["my_role"] == "member"
    ws_id = admin_ws[0]["id"]

    # Server enforces 403 for Demo Member on admin actions, 201 for Demo Admin
    assert (
        member_client.post(
            f"/api/workspaces/{ws_id}/invites",
            json={"email": "new@example.com", "role": "member"},
            headers={"X-CSRF-Token": member_csrf},
        ).status_code
        == 403
    )
    assert (
        admin_client.post(
            f"/api/workspaces/{ws_id}/invites",
            json={"email": "new@example.com", "role": "member"},
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 201
    )


def test_startup_without_database_url_or_google_client_id_seeds_demo_and_enforces_rbac(
    monkeypatch, tmp_path
):
    """Server boots with SQLite default, creates tables, seeds demo workspace, and guards admin routes."""
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.setenv("DEMO_LOGIN", "true")
    monkeypatch.setenv("FEATURE_WORKSPACE", "true")

    assert db.normalize_database_url().startswith("sqlite:///")
    boot_db = tmp_path / "startup_boot.db"
    db.configure_engine(f"sqlite:///{boot_db.as_posix()}")

    try:
        with TestClient(app) as client:
            cfg = client.get("/api/auth/config")
            assert cfg.status_code == 200
            assert cfg.json()["google_client_id"] == ""
            assert cfg.json()["demo_login_enabled"] is True
            assert cfg.json()["debug_setup"] is False

            health = client.get("/health")
            assert health.status_code == 200
            assert health.json()["db"] == "ok"

            with db.SessionLocal() as session:
                ws = session.scalar(select(Workspace).where(Workspace.is_demo.is_(True)))
                assert ws is not None

            # Both Demo Admin and Demo Member can log in and Member is blocked with 403 on admin routes
            admin_res = client.post("/api/auth/demo", json={"role": "admin"})
            assert admin_res.status_code == 200
            assert admin_res.json()["user"]["demo_role"] == "admin"

            member_client = TestClient(app)
            mem_res = member_client.post("/api/auth/demo", json={"role": "member"})
            assert mem_res.status_code == 200
            mem_csrf = mem_res.json()["csrf_token"]
            assert mem_res.json()["user"]["demo_role"] == "member"

            workspaces = member_client.get("/api/workspaces").json()
            assert len(workspaces) == 1
            assert workspaces[0]["my_role"] == "member"

            ws_id = workspaces[0]["id"]
            assert (
                member_client.patch(
                    f"/api/workspaces/{ws_id}",
                    json={"name": "Hijack"},
                    headers={"X-CSRF-Token": mem_csrf},
                ).status_code
                == 403
            )
    finally:
        db.engine.dispose()
