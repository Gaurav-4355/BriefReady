"""Asyncio concurrency load test against multiple concurrent BriefReady Kanban boards."""

import asyncio
import os
import statistics
import sys
import tempfile
import time
from pathlib import Path

import httpx
from sqlalchemy import text

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import auth, db as app_db
from app.db_models import Base
from app.main import app


async def run_load_test(num_boards: int = 4, requests_per_board: int = 20) -> None:
    """Create concurrent workspaces/boards and measure board read/write/move latency."""
    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    db_path = tmp.name
    tmp.close()

    app_db.configure_engine(f"sqlite:///{db_path}")
    with app_db.engine.connect() as conn:
        conn.execute(text("PRAGMA journal_mode=WAL"))
        conn.execute(text("PRAGMA busy_timeout=5000"))
    Base.metadata.create_all(bind=app_db.engine)

    # Mock Google token verifier for synthetic load users
    orig_verify = auth.google_id_token.verify_oauth2_token
    auth.google_id_token.verify_oauth2_token = lambda t, r, audience=None: {
        "sub": f"load-{t}",
        "email": f"{t}@loadtest.local",
        "email_verified": True,
        "name": f"Load {t}",
        "iss": "https://accounts.google.com",
        "aud": "load-cid",
    }

    os.environ["GOOGLE_CLIENT_ID"] = "load-cid"
    app.state.limiter.enabled = False

    latencies_ms: list[float] = []
    errors = 0

    async def setup_board(worker_idx: int) -> tuple[httpx.Cookies, str, str]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            res = await client.post(
                "/api/auth/google",
                json={"credential": f"load-user-{worker_idx:02d}"},
            )
            csrf = res.json()["csrf_token"]
            headers = {"X-CSRF-Token": csrf}

            ws_res = await client.post(
                "/api/workspaces",
                json={"name": f"Board WS {worker_idx}"},
                headers=headers,
            )
            ws_id = ws_res.json()["id"]

            proj_res = await client.post(
                f"/api/workspaces/{ws_id}/projects",
                json={"name": f"Proj {worker_idx}"},
                headers=headers,
            )
            proj_id = proj_res.json()["id"]
            return client.cookies, csrf, proj_id

    async def board_worker(worker_idx: int, cookies: httpx.Cookies, csrf: str, proj_id: str) -> None:
        nonlocal errors
        transport = httpx.ASGITransport(app=app)
        headers = {"X-CSRF-Token": csrf}
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver", cookies=cookies) as client:
            for step in range(requests_per_board):
                t0 = time.perf_counter()
                c_res = await client.post(
                    f"/api/projects/{proj_id}/tasks",
                    json={"title": f"Task {worker_idx}-{step}", "status": "Backlog"},
                    headers=headers,
                )
                latencies_ms.append((time.perf_counter() - t0) * 1000.0)
                if c_res.status_code != 201:
                    errors += 1
                    continue
                task_id = c_res.json()["id"]

                t1 = time.perf_counter()
                m_res = await client.post(
                    f"/api/tasks/{task_id}/move",
                    json={"version": 1, "status": "In Progress"},
                    headers=headers,
                )
                latencies_ms.append((time.perf_counter() - t1) * 1000.0)
                if m_res.status_code != 200:
                    errors += 1

                t2 = time.perf_counter()
                g_res = await client.get(f"/api/projects/{proj_id}")
                latencies_ms.append((time.perf_counter() - t2) * 1000.0)
                if g_res.status_code != 200:
                    errors += 1

    try:
        setups = [await setup_board(i) for i in range(num_boards)]
        wall_start = time.perf_counter()
        await asyncio.gather(
            *(board_worker(i, *setups[i]) for i in range(num_boards))
        )
        wall_elapsed = time.perf_counter() - wall_start
    finally:
        auth.google_id_token.verify_oauth2_token = orig_verify
        app_db.engine.dispose()
        for suffix in ("", "-wal", "-shm"):
            p = Path(f"{db_path}{suffix}")
            if p.exists():
                try:
                    p.unlink()
                except OSError:
                    pass

    latencies_ms.sort()
    p50 = statistics.median(latencies_ms)
    p95_idx = min(len(latencies_ms) - 1, int(0.95 * len(latencies_ms)))
    p95 = latencies_ms[p95_idx]
    total_ops = len(latencies_ms)

    print(f"Concurrent boards: {num_boards}")
    print(f"Total HTTP operations: {total_ops}")
    print(f"Errors: {errors}")
    print(f"Total elapsed: {wall_elapsed:.2f}s")
    print(f"Throughput: {total_ops / wall_elapsed:.1f} req/s")
    print(f"Latency p50: {p50:.2f} ms")
    print(f"Latency p95: {p95:.2f} ms")


if __name__ == "__main__":
    asyncio.run(run_load_test())
