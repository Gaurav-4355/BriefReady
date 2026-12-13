"""Tests for Kanban CRUD, fractional ordering, optimistic concurrency, time entries, RBAC, and WebSockets."""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app import auth
from app.db_models import utcnow
from app.main import app


def _login(monkeypatch, sub: str, email: str, name: str) -> tuple[TestClient, str, str]:
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cid-kanban")
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": sub,
            "email": email,
            "email_verified": True,
            "name": name,
            "iss": "https://accounts.google.com",
            "aud": "cid-kanban",
        },
    )
    client = TestClient(app)
    res = client.post("/api/auth/google", json={"credential": f"google-id-token-for-{sub}"})
    assert res.status_code == 200
    body = res.json()
    return client, body["csrf_token"], body["user"]["id"]


def _setup_workspace_and_project(monkeypatch):
    admin, admin_csrf, admin_id = _login(monkeypatch, "k-admin", "admin@k.com", "Admin K")
    member, member_csrf, member_id = _login(monkeypatch, "k-member", "member@k.com", "Member K")
    outsider, outsider_csrf, _ = _login(monkeypatch, "k-out", "outsider@k.com", "Outsider K")

    ws_id = admin.post(
        "/api/workspaces",
        json={"name": "Kanban Studio"},
        headers={"X-CSRF-Token": admin_csrf},
    ).json()["id"]

    inv_tok = admin.post(
        f"/api/workspaces/{ws_id}/invites",
        json={"email": "member@k.com", "role": "member"},
        headers={"X-CSRF-Token": admin_csrf},
    ).json()["invite_token"]
    assert (
        member.post(
            "/api/invites/accept",
            json={"token": inv_tok},
            headers={"X-CSRF-Token": member_csrf},
        ).status_code
        == 200
    )

    proj_res = admin.post(
        f"/api/workspaces/{ws_id}/projects",
        json={"name": "Website Rebuild", "description": "Client delivery board"},
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert proj_res.status_code == 201
    proj_id = proj_res.json()["id"]
    return {
        "ws_id": ws_id,
        "proj_id": proj_id,
        "admin": admin,
        "admin_csrf": admin_csrf,
        "admin_id": admin_id,
        "member": member,
        "member_csrf": member_csrf,
        "member_id": member_id,
        "outsider": outsider,
        "outsider_csrf": outsider_csrf,
    }


def test_fractional_ordering_optimistic_concurrency_and_completed_at(monkeypatch):
    env = _setup_workspace_and_project(monkeypatch)
    admin, csrf, proj_id = env["admin"], env["admin_csrf"], env["proj_id"]

    # Create three tasks in Backlog -> positions 1024, 2048, 3072
    t1 = admin.post(
        f"/api/projects/{proj_id}/tasks",
        json={"title": "Design hero", "status": "Backlog", "weight": 3},
        headers={"X-CSRF-Token": csrf},
    ).json()
    t2 = admin.post(
        f"/api/projects/{proj_id}/tasks",
        json={"title": "Build footer", "status": "Backlog"},
        headers={"X-CSRF-Token": csrf},
    ).json()
    t3 = admin.post(
        f"/api/projects/{proj_id}/tasks",
        json={"title": "Setup DNS", "status": "Backlog"},
        headers={"X-CSRF-Token": csrf},
    ).json()

    assert t1["position"] == 1024.0
    assert t2["position"] == 2048.0
    assert t3["position"] == 3072.0

    # Move t3 between t1 and t2 -> midpoint 1536.0; only t3's version bumps
    moved = admin.post(
        f"/api/tasks/{t3['id']}/move",
        json={
            "version": t3["version"],
            "status": "Backlog",
            "after_task_id": t1["id"],
            "before_task_id": t2["id"],
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert moved.status_code == 200
    assert moved.json()["position"] == 1536.0
    assert moved.json()["version"] == 2

    # Stale version move must return 409 Conflict
    stale_move = admin.post(
        f"/api/tasks/{t3['id']}/move",
        json={"version": 1, "status": "In Progress"},
        headers={"X-CSRF-Token": csrf},
    )
    assert stale_move.status_code == 409

    # Move into Done sets completed_at; moving back to Review clears completed_at
    done_res = admin.post(
        f"/api/tasks/{t3['id']}/move",
        json={"version": 2, "status": "Done"},
        headers={"X-CSRF-Token": csrf},
    )
    assert done_res.status_code == 200
    assert done_res.json()["completed_at"] is not None

    reopen_res = admin.post(
        f"/api/tasks/{t3['id']}/move",
        json={"version": 3, "status": "Review"},
        headers={"X-CSRF-Token": csrf},
    )
    assert reopen_res.status_code == 200
    assert reopen_res.json()["completed_at"] is None


def test_time_entries_validation_checklist_comments_and_activity_log(monkeypatch):
    env = _setup_workspace_and_project(monkeypatch)
    admin, a_csrf = env["admin"], env["admin_csrf"]
    member, m_csrf = env["member"], env["member_csrf"]
    proj_id = env["proj_id"]

    # Member cannot set custom task weight > 1 or create project
    assert (
        member.post(
            f"/api/workspaces/{env['ws_id']}/projects",
            json={"name": "Unauthorized Proj"},
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 403
    )
    assert (
        member.post(
            f"/api/projects/{proj_id}/tasks",
            json={"title": "Heavy task", "weight": 5},
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 403
    )

    # Admin creates a task assigned to admin
    admin_task = admin.post(
        f"/api/projects/{proj_id}/tasks",
        json={"title": "API Auth", "assignee_id": env["admin_id"], "weight": 3},
        headers={"X-CSRF-Token": a_csrf},
    ).json()

    # Member cannot edit/move admin's task, but CAN comment and log own time
    assert (
        member.patch(
            f"/api/tasks/{admin_task['id']}",
            json={"version": 1, "title": "Hijacked"},
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 403
    )
    assert (
        member.post(
            f"/api/tasks/{admin_task['id']}/comments",
            json={"body": "Looks good, reviewing endpoints."},
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 201
    )

    # Outsider gets 403 everywhere
    assert env["outsider"].get(f"/api/projects/{proj_id}").status_code == 403
    assert (
        env["outsider"]
        .post(
            f"/api/tasks/{admin_task['id']}/comments",
            json={"body": "IDOR"},
            headers={"X-CSRF-Token": env["outsider_csrf"]},
        )
        .status_code
        == 403
    )

    # Checklist add & toggle by admin
    cl = admin.post(
        f"/api/tasks/{admin_task['id']}/checklist",
        json={"text": "Verify JWT claims"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()
    assert (
        admin.patch(
            f"/api/checklist-items/{cl['id']}",
            json={"done": True},
            headers={"X-CSRF-Token": a_csrf},
        ).json()["done"]
        is True
    )

    # Time entries: start timer, reject duplicate active timer, stop timer
    timer = member.post(
        f"/api/tasks/{admin_task['id']}/time-entries/start",
        json={"note": "Code review"},
        headers={"X-CSRF-Token": m_csrf},
    )
    assert timer.status_code == 201
    entry_id = timer.json()["id"]
    assert (
        member.post(
            f"/api/tasks/{admin_task['id']}/time-entries/start",
            json={},
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 409
    )
    stopped = member.post(
        f"/api/time-entries/{entry_id}/stop",
        headers={"X-CSRF-Token": m_csrf},
    )
    assert stopped.status_code == 200
    assert stopped.json()["minutes"] >= 1

    # Manual time validation: future, >24h, inverted, overlap
    now = utcnow()
    assert (
        member.post(
            f"/api/tasks/{admin_task['id']}/time-entries/manual",
            json={
                "started_at": (now + timedelta(hours=1)).isoformat(),
                "ended_at": (now + timedelta(hours=2)).isoformat(),
            },
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 400
    )
    assert (
        member.post(
            f"/api/tasks/{admin_task['id']}/time-entries/manual",
            json={
                "started_at": (now - timedelta(hours=30)).isoformat(),
                "ended_at": (now - timedelta(hours=2)).isoformat(),
            },
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 400
    )

    valid_start = now - timedelta(hours=4)
    valid_end = now - timedelta(hours=2)
    assert (
        member.post(
            f"/api/tasks/{admin_task['id']}/time-entries/manual",
            json={"started_at": valid_start.isoformat(), "ended_at": valid_end.isoformat(), "note": "Deep work"},
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 201
    )

    # Overlapping entry rejected
    assert (
        member.post(
            f"/api/tasks/{admin_task['id']}/time-entries/manual",
            json={
                "started_at": (now - timedelta(hours=3)).isoformat(),
                "ended_at": (now - timedelta(hours=1)).isoformat(),
            },
            headers={"X-CSRF-Token": m_csrf},
        ).status_code
        == 400
    )

    # Activity log contains actions
    board = member.get(f"/api/projects/{proj_id}").json()
    actions = {a["action"] for a in board["activity"]}
    assert {"project.created", "task.created", "comment.created", "checklist.added", "time.manual"}.issubset(
        actions
    )


def test_websocket_auth_presence_event_delivery_and_polling_fallback(monkeypatch):
    env = _setup_workspace_and_project(monkeypatch)
    proj_id = env["proj_id"]
    anon = TestClient(app)

    # Anonymous rejected
    with pytest.raises(WebSocketDisconnect):
        with anon.websocket_connect(f"/ws/projects/{proj_id}"):
            pass

    # Non-member rejected
    with pytest.raises(WebSocketDisconnect):
        with env["outsider"].websocket_connect(f"/ws/projects/{proj_id}"):
            pass

    # Member connects, receives presence, then receives task.created broadcast when admin creates a task
    with env["member"].websocket_connect(f"/ws/projects/{proj_id}") as ws:
        initial = ws.receive_json()
        assert initial["type"] == "presence.updated"
        assert any(p["user_id"] == env["member_id"] for p in initial["presence"])

        created = env["admin"].post(
            f"/api/projects/{proj_id}/tasks",
            json={"title": "Realtime card"},
            headers={"X-CSRF-Token": env["admin_csrf"]},
        )
        assert created.status_code == 201

        event = ws.receive_json()
        assert event["type"] == "task.created"
        assert event["payload"]["task"]["title"] == "Realtime card"

    # Polling fallback returns changes
    changes = env["member"].get(f"/api/projects/{proj_id}/changes").json()
    assert any(t["title"] == "Realtime card" for t in changes["tasks"])
