"""Post-deploy smoke test against a running BriefReady backend URL.

Usage:
    python scripts/smoke_test.py https://briefready-lznf.onrender.com
"""

import sys
import httpx


def run_smoke_test(base_url: str) -> int:
    url = base_url.rstrip("/")
    checks: list[tuple[str, bool, str]] = []

    with httpx.Client(timeout=60.0) as client:
        # 1. Health & DB check
        try:
            r = client.get(f"{url}/health")
            body = r.json()
            ok = r.status_code == 200 and body.get("status") == "ok" and body.get("db") == "ok"
            checks.append(("GET /health", ok, f"status={r.status_code} db={body.get('db')}"))
        except Exception as exc:
            checks.append(("GET /health", False, str(exc)))

        # 2. Auth config runtime endpoint
        demo_enabled = False
        try:
            r = client.get(f"{url}/api/auth/config")
            cfg = r.json()
            demo_enabled = bool(cfg.get("demo_login_enabled"))
            ok = r.status_code == 200 and "workspace_enabled" in cfg
            checks.append(("GET /api/auth/config", ok, f"status={r.status_code} demo={demo_enabled}"))
        except Exception as exc:
            checks.append(("GET /api/auth/config", False, str(exc)))

        # 3. Core anonymous BriefReady analyzer
        try:
            r = client.post(
                f"{url}/api/analyze",
                json={"request_text": "Build a modern website quickly."},
            )
            body = r.json()
            ok = r.status_code == 200 and isinstance(body.get("brief"), list) and len(body["brief"]) == 8
            checks.append(("POST /api/analyze", ok, f"status={r.status_code} brief_fields={len(body.get('brief', []))}"))
        except Exception as exc:
            checks.append(("POST /api/analyze", False, str(exc)))

        # 4. Demo Admin + Demo Member + 403 RBAC check (when DEMO_LOGIN=true)
        if demo_enabled:
            with httpx.Client(timeout=30.0) as admin_cli, httpx.Client(timeout=30.0) as member_cli:
                try:
                    ar = admin_cli.post(f"{url}/api/auth/demo", json={"role": "admin"})
                    mr = member_cli.post(f"{url}/api/auth/demo", json={"role": "member"})
                    a_csrf = ar.json().get("csrf_token", "")
                    m_csrf = mr.json().get("csrf_token", "")
                    ws_list = admin_cli.get(f"{url}/api/workspaces").json()
                    ws_id = ws_list[0]["id"]
                    inv_member = member_cli.post(
                        f"{url}/api/workspaces/{ws_id}/invites",
                        json={"email": "smoke-test@example.com", "role": "member"},
                        headers={"X-CSRF-Token": m_csrf},
                    )
                    inv_admin = admin_cli.post(
                        f"{url}/api/workspaces/{ws_id}/invites",
                        json={"email": "smoke-test@example.com", "role": "member"},
                        headers={"X-CSRF-Token": a_csrf},
                    )
                    rbac_ok = (
                        ar.status_code == 200
                        and mr.status_code == 200
                        and inv_member.status_code == 403
                        and inv_admin.status_code == 201
                    )
                    checks.append(
                        (
                            "Demo Admin/Member + RBAC 403",
                            rbac_ok,
                            f"member_invite={inv_member.status_code} admin_invite={inv_admin.status_code}",
                        )
                    )
                except Exception as exc:
                    checks.append(("Demo Admin/Member + RBAC 403", False, str(exc)))

    failed = 0
    for name, ok, detail in checks:
        tag = "PASS" if ok else "FAIL"
        if not ok:
            failed += 1
        print(f"[{tag}] {name}: {detail}")

    return 1 if failed else 0


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
    raise SystemExit(run_smoke_test(target))
