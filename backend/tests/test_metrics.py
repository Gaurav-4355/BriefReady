"""Fixed-fixture tests for recorded-activity contribution metrics, visibility RBAC, and CSV export."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app import auth, db as app_db
from app.db_models import Project, Task, TimeEntry, utcnow
from app.main import app


def _login(monkeypatch, sub: str, email: str, name: str) -> tuple[TestClient, str, str]:
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cid-metrics")
    monkeypatch.setattr(
        auth.google_id_token,
        "verify_oauth2_token",
        lambda t, r, audience=None: {
            "sub": sub,
            "email": email,
            "email_verified": True,
            "name": name,
            "iss": "https://accounts.google.com",
            "aud": "cid-metrics",
        },
    )
    client = TestClient(app)
    res = client.post("/api/auth/google", json={"credential": f"google-id-token-for-{sub}"})
    assert res.status_code == 200
    body = res.json()
    return client, body["csrf_token"], body["user"]["id"]


def test_metrics_exact_fixtures_ontime_edge_cases_and_visibility(monkeypatch):
    admin, a_csrf, admin_id = _login(monkeypatch, "m-alice", "alice@m.com", "Alice")
    member, m_csrf, bob_id = _login(monkeypatch, "m-bob", "bob@m.com", "Bob")
    outsider, _, _ = _login(monkeypatch, "m-out", "out@m.com", "Outsider")

    ws_id = admin.post(
        "/api/workspaces",
        json={"name": "Metrics Team"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["id"]

    inv_tok = admin.post(
        f"/api/workspaces/{ws_id}/invites",
        json={"email": "bob@m.com", "role": "member"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()["invite_token"]
    member.post(
        "/api/invites/accept",
        json={"token": inv_tok},
        headers={"X-CSRF-Token": m_csrf},
    )

    proj = admin.post(
        f"/api/workspaces/{ws_id}/projects",
        json={"name": "Core Build"},
        headers={"X-CSRF-Token": a_csrf},
    ).json()
    proj_id = proj["id"]

    # Empty project edge case
    empty_res = admin.get(f"/api/projects/{proj_id}/metrics").json()
    assert empty_res["team_totals"]["completed_count"] == 0
    assert empty_res["team_totals"]["progress_pct"] == 0.0
    assert empty_res["team_totals"]["on_time_rate"] is None
    assert empty_res["team_totals"]["avg_cycle_hours"] is None

    # Seed fixed relative dates so past/overdue is deterministic
    now = utcnow()
    d1 = now - timedelta(days=10)
    d2 = now - timedelta(days=8)
    d3 = now - timedelta(days=5)
    d4 = now - timedelta(days=4)

    with app_db.SessionLocal() as session:
        # 1. Completed ON its due date (same calendar day, 3 hours later -> ON TIME), cycle = 24h
        t1 = Task(
            project_id=proj_id,
            title="Done on due date",
            status="Done",
            assignee_id=admin_id,
            created_by=admin_id,
            weight=4,
            due_date=datetime(d2.year, d2.month, d2.day, 10, 0, tzinfo=timezone.utc),
            created_at=datetime(d2.year, d2.month, d2.day, 10, 0, tzinfo=timezone.utc) - timedelta(hours=24),
            completed_at=datetime(d2.year, d2.month, d2.day, 13, 0, tzinfo=timezone.utc),
        )
        # 2. Completed LATE (due d3, completed d4), cycle = 48h
        t2 = Task(
            project_id=proj_id,
            title="Done late",
            status="Done",
            assignee_id=bob_id,
            created_by=admin_id,
            weight=3,
            due_date=datetime(d3.year, d3.month, d3.day, 12, 0, tzinfo=timezone.utc),
            created_at=datetime(d4.year, d4.month, d4.day, 12, 0, tzinfo=timezone.utc) - timedelta(hours=48),
            completed_at=datetime(d4.year, d4.month, d4.day, 12, 0, tzinfo=timezone.utc),
        )
        # 3. Completed WITHOUT due date -> counts in completed, excluded from on-time denominator! Cycle = 24h
        t3 = Task(
            project_id=proj_id,
            title="Done no due date",
            status="Done",
            assignee_id=admin_id,
            created_by=admin_id,
            weight=2,
            due_date=None,
            created_at=datetime(d4.year, d4.month, d4.day, 12, 0, tzinfo=timezone.utc) - timedelta(hours=24),
            completed_at=datetime(d4.year, d4.month, d4.day, 12, 0, tzinfo=timezone.utc),
        )
        # 4. Reopened task (status != Done, completed_at=None) AND overdue open task!
        t4 = Task(
            project_id=proj_id,
            title="Reopened & overdue",
            status="In Progress",
            assignee_id=bob_id,
            created_by=admin_id,
            weight=5,
            due_date=now - timedelta(days=2),
            created_at=d1,
            completed_at=None,
        )
        session.add_all([t1, t2, t3, t4])
        session.flush()

        # Time entries across two days: Bob logs 45m on d1 and 75m on d4 (= 120m); Alice logs 90m on d2
        session.add_all(
            [
                TimeEntry(
                    task_id=t2.id,
                    user_id=bob_id,
                    started_at=d1,
                    ended_at=d1 + timedelta(minutes=45),
                    minutes=45,
                    source="manual",
                ),
                TimeEntry(
                    task_id=t2.id,
                    user_id=bob_id,
                    started_at=d4,
                    ended_at=d4 + timedelta(minutes=75),
                    minutes=75,
                    source="manual",
                ),
                TimeEntry(
                    task_id=t1.id,
                    user_id=admin_id,
                    started_at=d2,
                    ended_at=d2 + timedelta(minutes=90),
                    minutes=90,
                    source="manual",
                ),
            ]
        )
        session.commit()

    # Admin full metrics check
    full = admin.get(f"/api/projects/{proj_id}/metrics").json()
    totals = full["team_totals"]
    assert totals["total_tasks"] == 4
    assert totals["completed_count"] == 3
    assert totals["open_tasks"] == 1
    assert totals["overdue_tasks"] == 1
    assert totals["total_weight"] == 14
    assert totals["done_weight"] == 9  # 4 + 3 + 2
    assert totals["progress_pct"] == 64.3  # round(9/14 * 100, 1)
    assert totals["on_time_eligible_count"] == 2  # t1 and t2 only
    assert totals["on_time_rate"] == 50.0  # t1 on time, t2 late
    assert totals["avg_cycle_hours"] == 33.0  # (27 + 48 + 24) / 3 = 33.0
    assert totals["time_logged_minutes"] == 210  # 45 + 75 + 90

    assert "These numbers come only from recorded activity" in full["disclaimer"]
    assert len(full["members_detail"]) == 2
    alice_row = next(r for r in full["members_detail"] if r["name"] == "Alice")
    bob_row = next(r for r in full["members_detail"] if r["name"] == "Bob")
    assert alice_row["completed_count"] == 2
    assert alice_row["completed_weight"] == 6
    assert alice_row["time_logged_minutes"] == 90
    assert bob_row["completed_count"] == 1
    assert bob_row["completed_weight"] == 3
    assert bob_row["open_tasks"] == 1
    assert bob_row["time_logged_minutes"] == 120

    # Date range filter excluding d1 & d2 -> only t2, t3 completed, Bob's 75m entry on d4!
    filtered = admin.get(
        f"/api/workspaces/{ws_id}/metrics",
        params={"start": d3.date().isoformat(), "end": now.date().isoformat()},
    ).json()
    assert filtered["team_totals"]["completed_count"] == 2
    assert filtered["team_totals"]["time_logged_minutes"] == 75

    # Default FEATURE_MEMBER_VISIBILITY (self): member sees only self in members_detail + team totals
    monkeypatch.setenv("FEATURE_MEMBER_VISIBILITY", "self")
    member_view = member.get(f"/api/projects/{proj_id}/metrics").json()
    assert member_view["visibility"] == "self"
    assert len(member_view["members_detail"]) == 1
    assert member_view["members_detail"][0]["user_id"] == bob_id
    assert member_view["team_totals"]["completed_count"] == 3

    # When FEATURE_MEMBER_VISIBILITY=all, member sees all members
    monkeypatch.setenv("FEATURE_MEMBER_VISIBILITY", "all")
    member_all = member.get(f"/api/projects/{proj_id}/metrics").json()
    assert member_all["visibility"] == "all"
    assert len(member_all["members_detail"]) == 2

    # Outsider gets 403
    assert outsider.get(f"/api/projects/{proj_id}/metrics").status_code == 403
    assert outsider.get(f"/api/workspaces/{ws_id}/metrics").status_code == 403

    # CSV export includes disclaimer and member data
    csv_res = admin.get(f"/api/projects/{proj_id}/metrics/csv")
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers["content-type"]
    assert "These numbers come only from recorded activity" in csv_res.text
    assert "Alice,2,6,0,90" in csv_res.text
