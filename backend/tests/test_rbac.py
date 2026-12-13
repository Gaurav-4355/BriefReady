"""Full RBAC authorization matrix and IDOR tests for workspaces, members, invites, and skills."""

from datetime import timedelta

from fastapi.testclient import TestClient

from app import auth, db
from app.db_models import Invite, utcnow
from app.main import app


def _login_user(monkeypatch, sub: str, email: str, name: str) -> tuple[TestClient, str]:
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cid-rbac")
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": sub,
            "email": email,
            "email_verified": True,
            "name": name,
            "iss": "https://accounts.google.com",
            "aud": "cid-rbac",
        },
    )
    client = TestClient(app)
    res = client.post("/api/auth/google", json={"credential": f"token-for-{sub}"})
    assert res.status_code == 200
    return client, res.json()["csrf_token"]


def test_rbac_authorization_matrix_and_idor_protection(monkeypatch):
    anon = TestClient(app)
    admin_client, admin_csrf = _login_user(monkeypatch, "sub-a", "admin@a.com", "Admin A")
    member_client, member_csrf = _login_user(monkeypatch, "sub-m", "member@a.com", "Member A")
    outsider_client, outsider_csrf = _login_user(monkeypatch, "sub-o", "outsider@b.com", "Outsider B")

    # Admin A creates Workspace A; Outsider B creates Workspace B
    ws_a_res = admin_client.post(
        "/api/workspaces",
        json={"name": "Agency A"},
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert ws_a_res.status_code == 201
    ws_a = ws_a_res.json()["id"]

    ws_b_res = outsider_client.post(
        "/api/workspaces",
        json={"name": "Agency B"},
        headers={"X-CSRF-Token": outsider_csrf},
    )
    assert ws_b_res.status_code == 201
    ws_b = ws_b_res.json()["id"]

    # Admin A invites Member A
    inv_res = admin_client.post(
        f"/api/workspaces/{ws_a}/invites",
        json={"email": "member@a.com", "role": "member"},
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert inv_res.status_code == 201
    inv_token = inv_res.json()["invite_token"]

    # Wrong email cannot accept invite
    assert (
        outsider_client.post(
            "/api/invites/accept",
            json={"token": inv_token},
            headers={"X-CSRF-Token": outsider_csrf},
        ).status_code
        == 403
    )

    # Matching email accepts invite
    acc_res = member_client.post(
        "/api/invites/accept",
        json={"token": inv_token},
        headers={"X-CSRF-Token": member_csrf},
    )
    assert acc_res.status_code == 200
    assert acc_res.json()["my_role"] == "member"

    # Reusing the same invite fails with 409
    assert (
        member_client.post(
            "/api/invites/accept",
            json={"token": inv_token},
            headers={"X-CSRF-Token": member_csrf},
        ).status_code
        == 409
    )

    # Authorization matrix across Workspace A endpoints
    # 1. Anonymous -> 401/403
    assert anon.get("/api/workspaces").status_code == 401
    assert anon.get(f"/api/workspaces/{ws_a}/members").status_code == 401
    assert anon.patch(f"/api/workspaces/{ws_a}", json={"name": "Hacked"}).status_code == 401

    # 2. Outsider B (member of another workspace) -> IDOR 403 on every Workspace A resource
    assert outsider_client.get(f"/api/workspaces/{ws_a}/members").status_code == 403
    assert outsider_client.get(f"/api/workspaces/{ws_a}/invites").status_code == 403
    assert (
        outsider_client.patch(
            f"/api/workspaces/{ws_a}",
            json={"name": "IDOR Rename"},
            headers={"X-CSRF-Token": outsider_csrf},
        ).status_code
        == 403
    )
    assert (
        outsider_client.delete(
            f"/api/workspaces/{ws_a}",
            headers={"X-CSRF-Token": outsider_csrf},
        ).status_code
        == 403
    )
    # And Admin A cannot access Workspace B either
    assert admin_client.get(f"/api/workspaces/{ws_b}/members").status_code == 403

    # 3. Member A -> can read members & leave, CANNOT rename/delete/invite/change roles
    members_res = member_client.get(f"/api/workspaces/{ws_a}/members")
    assert members_res.status_code == 200
    assert len(members_res.json()) == 2
    member_id = [m["user_id"] for m in members_res.json() if m["email"] == "member@a.com"][0]
    admin_id = [m["user_id"] for m in members_res.json() if m["email"] == "admin@a.com"][0]

    assert (
        member_client.patch(
            f"/api/workspaces/{ws_a}",
            json={"name": "Member Rename"},
            headers={"X-CSRF-Token": member_csrf},
        ).status_code
        == 403
    )
    assert (
        member_client.post(
            f"/api/workspaces/{ws_a}/invites",
            json={"email": "x@y.com", "role": "member"},
            headers={"X-CSRF-Token": member_csrf},
        ).status_code
        == 403
    )
    assert (
        member_client.patch(
            f"/api/workspaces/{ws_a}/members/{member_id}",
            json={"role": "admin"},
            headers={"X-CSRF-Token": member_csrf},
        ).status_code
        == 403
    )
    assert (
        member_client.delete(
            f"/api/workspaces/{ws_a}/members/{admin_id}",
            headers={"X-CSRF-Token": member_csrf},
        ).status_code
        == 403
    )

    # 4. Last admin cannot leave, cannot be demoted, cannot be removed
    assert (
        admin_client.post(
            f"/api/workspaces/{ws_a}/leave",
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 400
    )
    assert (
        admin_client.patch(
            f"/api/workspaces/{ws_a}/members/{admin_id}",
            json={"role": "member"},
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 400
    )
    assert (
        admin_client.delete(
            f"/api/workspaces/{ws_a}/members/{admin_id}",
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 400
    )

    # Admin promotes Member A, then Admin A CAN leave!
    prom = admin_client.patch(
        f"/api/workspaces/{ws_a}/members/{member_id}",
        json={"role": "admin"},
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert prom.status_code == 200
    assert prom.json()["role"] == "admin"

    assert (
        admin_client.post(
            f"/api/workspaces/{ws_a}/leave",
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 200
    )

    # Member A (now admin) can rename and delete workspace
    renamed = member_client.patch(
        f"/api/workspaces/{ws_a}",
        json={"name": "Agency A Renamed"},
        headers={"X-CSRF-Token": member_csrf},
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Agency A Renamed"

    assert (
        member_client.delete(
            f"/api/workspaces/{ws_a}",
            headers={"X-CSRF-Token": member_csrf},
        ).status_code
        == 200
    )


def test_expired_invite_admin_emails_bootstrap_and_self_declared_skills(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAILS", "boss@agency.com")
    boss, boss_csrf = _login_user(monkeypatch, "sub-boss", "boss@agency.com", "Boss")
    staff, staff_csrf = _login_user(monkeypatch, "sub-staff", "staff@agency.com", "Staff")

    # Staff not in ADMIN_EMAILS cannot create a workspace
    assert (
        staff.post(
            "/api/workspaces",
            json={"name": "Unauthorized"},
            headers={"X-CSRF-Token": staff_csrf},
        ).status_code
        == 403
    )

    ws_id = boss.post(
        "/api/workspaces",
        json={"name": "Boss Studio"},
        headers={"X-CSRF-Token": boss_csrf},
    ).json()["id"]

    inv_tok = boss.post(
        f"/api/workspaces/{ws_id}/invites",
        json={"email": "staff@agency.com", "role": "member"},
        headers={"X-CSRF-Token": boss_csrf},
    ).json()["invite_token"]

    # Expire invite
    with db.SessionLocal() as session:
        inv = session.query(Invite).first()
        inv.expires_at = utcnow() - timedelta(hours=1)
        session.commit()

    assert (
        staff.post(
            "/api/invites/accept",
            json={"token": inv_tok},
            headers={"X-CSRF-Token": staff_csrf},
        ).status_code
        == 400
    )

    # Self-declared skills
    sk_res = staff.patch(
        "/api/users/me/skills",
        json={"skills": [" React ", "react", "FastAPI", "Figma"]},
        headers={"X-CSRF-Token": staff_csrf},
    )
    assert sk_res.status_code == 200
    assert sk_res.json()["skills"] == ["React", "FastAPI", "Figma"]


def test_endpoint_role_authorization_matrix(monkeypatch):
    anon = TestClient(app)
    admin, a_csrf = _login_user(monkeypatch, "mx-admin", "admin@mx.com", "Admin MX")
    member, m_csrf = _login_user(monkeypatch, "mx-member", "member@mx.com", "Member MX")
    outsider, o_csrf = _login_user(monkeypatch, "mx-out", "outsider@mx.com", "Outsider MX")

    ws_id = admin.post(
        "/api/workspaces",
        json={"name": "Matrix WS"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["id"]
    inv_tok = admin.post(
        f"/api/workspaces/{ws_id}/invites",
        json={"email": "member@mx.com", "role": "member"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["invite_token"]
    member.post("/api/invites/accept", json={"token": inv_tok}, headers={"X-CSRF-Token": m_csrf})

    proj_id = admin.post(
        f"/api/workspaces/{ws_id}/projects",
        json={"name": "Matrix Board"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["id"]
    admin_task = admin.post(
        f"/api/projects/{proj_id}/tasks",
        json={"title": "Admin Card"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["id"]

    # Matrix: (method, path, payload, {anon, outsider, member, admin})
    matrix = [
        ("GET", f"/api/workspaces/{ws_id}/members", None, (401, 403, 200, 200)),
        ("GET", f"/api/workspaces/{ws_id}/invites", None, (401, 403, 403, 200)),
        ("POST", f"/api/workspaces/{ws_id}/projects", {"name": "New Proj"}, (401, 403, 403, 201)),
        ("GET", f"/api/projects/{proj_id}", None, (401, 403, 200, 200)),
        ("PATCH", f"/api/tasks/{admin_task}", {"version": 1, "title": "Edited"}, (401, 403, 403, 200)),
        ("GET", f"/api/projects/{proj_id}/metrics", None, (401, 403, 200, 200)),
        (
            "POST",
            f"/api/projects/{proj_id}/task-suggestions/approve",
            {"approvals": [{"task_id": admin_task, "approve": True}]},
            (401, 403, 403, 200),
        ),
        ("PATCH", f"/api/workspaces/{ws_id}", {"name": "Renamed WS"}, (401, 403, 403, 200)),
    ]

    actors = [
        (anon, None),
        (outsider, o_csrf),
        (member, m_csrf),
        (admin, a_csrf),
    ]
    for method, path, body, expected_statuses in matrix:
        for (cli, csrf), exp in zip(actors, expected_statuses):
            headers = {"X-CSRF-Token": csrf} if csrf else {}
            r = cli.request(method, path, json=body, headers=headers)
            assert r.status_code == exp, f"{method} {path} expected {exp}, got {r.status_code}"
