"""Tests for audit logging, GDPR-style export/delete cascade, anonymous zero-storage, and health DB check."""

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app import auth, db as app_db
from app.db_models import AuditLog, User, Workspace
from app.main import app


def _login(monkeypatch, sub: str, email: str, name: str) -> tuple[TestClient, str, str]:
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cid-priv")
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": sub,
            "email": email,
            "email_verified": True,
            "name": name,
            "iss": "https://accounts.google.com",
            "aud": "cid-priv",
        },
    )
    client = TestClient(app)
    res = client.post("/api/auth/google", json={"credential": f"google-id-token-for-{sub}"})
    assert res.status_code == 200
    body = res.json()
    return client, body["csrf_token"], body["user"]["id"]


def test_audit_log_privacy_export_cascade_delete_and_health_db(monkeypatch):
    admin, a_csrf, admin_id = _login(monkeypatch, "p-admin", "admin@p.com", "Alice")
    member, m_csrf, member_id = _login(monkeypatch, "p-member", "member@p.com", "Bob")

    # Health check verifies DB
    health = admin.get("/health")
    assert health.status_code == 200
    assert health.json()["db"] == "ok"

    ws_id = admin.post(
        "/api/workspaces",
        json={"name": "Shared Agency"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["id"]

    inv_tok = admin.post(
        f"/api/workspaces/{ws_id}/invites",
        json={"email": "member@p.com", "role": "member"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["invite_token"]
    member.post(
        "/api/invites/accept",
        json={"token": inv_tok},
        headers={"X-CSRF-Token": m_csrf},
    )
    admin.patch(
        f"/api/workspaces/{ws_id}/members/{member_id}",
        json={"role": "admin"},
        headers={"X-CSRF-Token": a_csrf},
    )
    admin.patch(
        f"/api/workspaces/{ws_id}/members/{member_id}",
        json={"role": "member"},
        headers={"X-CSRF-Token": a_csrf},
    )

    proj_id = admin.post(
        f"/api/workspaces/{ws_id}/projects",
        json={"name": "Team Board"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["id"]

    t_res = member.post(
        f"/api/projects/{proj_id}/tasks",
        json={"title": "Member task"},
        headers={"X-CSRF-Token": m_csrf},
    ).json()
    member.post(
        f"/api/tasks/{t_res['id']}/comments",
        json={"body": "Privacy comment"},
        headers={"X-CSRF-Token": m_csrf},
    )

    # Verify audit log recorded invite & role changes
    with app_db.SessionLocal() as session:
        audit_actions = set(session.scalars(select(AuditLog.action)).all())
    assert {"invite.created", "invite.accepted", "member.role_changed"}.issubset(audit_actions)

    # Export data for Bob
    export_res = member.get("/api/users/me/export")
    assert export_res.status_code == 200
    exported = export_res.json()
    assert exported["user"]["email"] == "member@p.com"
    assert len(exported["tasks"]) == 1
    assert len(exported["comments"]) == 1

    # Alice is sole admin in shared workspace -> blocked from account deletion until promoting another admin
    blocked = admin.delete("/api/users/me", headers={"X-CSRF-Token": a_csrf})
    assert blocked.status_code == 409

    # Bob deletes his account cleanly -> CSRF required, sessions/comments removed, shared task survives
    assert member.delete("/api/users/me").status_code == 403
    deleted = member.delete("/api/users/me", headers={"X-CSRF-Token": m_csrf})
    assert deleted.status_code == 200
    assert deleted.json()["status"] == "account_deleted"
    assert member.get("/api/auth/me").status_code == 401

    board = admin.get(f"/api/projects/{proj_id}").json()
    assert len(board["tasks"]) == 1

    # Anonymous analyze stores zero user/workspace/project rows
    anon = TestClient(app)
    anon.post("/api/analyze", json={"request_text": "Build a modern website quickly."})
    with app_db.SessionLocal() as session:
        assert session.get(User, member_id) is None
        assert session.scalar(select(func.count()).select_from(Workspace)) == 1
