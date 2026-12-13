# BriefReady

Turn messy client project requests into a verified, editable project brief — separating **Confirmed** facts, **Unclear** phrasing, and **Missing** decisions — and optionally collaborate on team Kanban boards with admin-approved task generation.

> **Core rule:** The AI only *proposes*. Plain deterministic code *verifies* quotes against the original text. Any unconfirmed brief field reads `To be confirmed`.

## 2-Minute Walkthrough

1. **Anonymous Brief Verifier (`/`) — zero sign-in, zero server storage:**
   - Click **Try a sample...** (e.g., *2. Detailed dental clinic RFP* or *1. Vague website request*) and click **Analyse request** (`Ctrl+Enter`).
   - Left panel highlights exact verified quotes in the client message (`green` = Confirmed, `amber` = Unclear). Live Vagueness Meter scans locally while you type.
   - Right panel shows **Review** (Verification Report + label evidence), **Questions** (prioritised quick-pick questions requiring explicit **Confirm**, plus privacy-preserving `/client` URL-fragment Answer Page & Message Composer), **Brief & Checklist** (8 deterministic fields, readiness score `0–100`, editable Done/Pending checklist, copy), and **Change request check** (Scope-creep guard).
   - Paste a client reply on the left and click **Re-check** to confirm new points and inspect the before/after change log.
2. **Team Workspaces, Kanban & Dashboard (`/workspace`, optional login):**
   - Sign in with **Google Sign-In** or enable `DEMO_LOGIN=true` on local/staging to click **Try demo workspace**.
   - Click **Save to workspace** on any verified brief (requires explicit consent checkbox), then open `/workspace` to:
     - Generate task suggestions **strictly from verified Confirmed points** (Unclear/Missing become `Waiting for client` cards) with self-declared skill + open-workload hints — never auto-assigned, and never created on the board without an **Admin** clicking **Approve selected**.
     - Drag/reorder cards across `Backlog`, `To Do`, `In Progress`, `Review`, `Done`, and `Waiting for client` with `@dnd-kit`, optimistic rollback on `409` conflicts, checklists, comments, timers/manual time entries, live WebSockets (`/ws/projects/{id}`), and `/changes` polling fallback.
     - View **Progress & Contribution** (recorded activity charts + accessible tables + CSV export) and **Privacy & Data** (self-serve JSON export & cascade account deletion).

## Architecture & Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Mermaid system diagrams (anonymous verification flow + workspace OAuth/RBAC/real-time flow)
- [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md) — Key engineering trade-offs (PostgreSQL, server-side hashed cookies, Vercel proxy, fractional ordering, WS + polling fallback)
- [docs/STACK_AND_SERVICES.md](docs/STACK_AND_SERVICES.md) — Verified dependency versions, LLM/OAuth/hosting services
- [docs/PLAN_VS_BUILD.md](docs/PLAN_VS_BUILD.md) — Feature checklist mapped to files in this repo
- [docs/EVAL.md](docs/EVAL.md) — Quantitative verification & latency results across `backend/eval/gold.json`

## Environment Variables

Copy `.env.example` to `.env` before starting:

| Variable | Side | Purpose | Default / Example |
| --- | --- | --- | --- |
| `LLM_PROVIDER` | Backend | LLM adapter (`groq`, `grok`, `gemini`, `openai`) | `groq` |
| `LLM_API_KEY` | Backend | Server-only API key (fallback Demo Mode works without a key) | `<secret>` |
| `LLM_MODEL` | Backend | Model identifier passed to provider | `openai/gpt-oss-120b` |
| `FRONTEND_URL` | Backend | Allowed CORS origin(s) with credentials | `http://localhost:5173` |
| `DATABASE_URL` | Backend | PostgreSQL connection URL (falls back to local SQLite in dev) | `postgresql://...` |
| `GOOGLE_CLIENT_ID` | Backend | Google OAuth Web Client ID for ID token verification | `...apps.googleusercontent.com` |
| `DEMO_LOGIN` | Backend | Enables daily-resetting demo sandbox login button (`false` in prod) | `false` |
| `ADMIN_EMAILS` | Backend | Optional comma-separated allowlist for workspace creation | *(empty = all signed-in users)* |
| `FEATURE_MEMBER_VISIBILITY` | Backend | `self` (members see own detail + team totals) or `all` | `self` |
| `VITE_API_URL` | Frontend | Backend base URL (`""` uses Vercel `/api/*` same-site proxy) | `http://localhost:8000` |
| `VITE_WS_URL` | Frontend | Optional explicit WebSocket host (`wss://...`) | *(optional)* |
| `VITE_GOOGLE_CLIENT_ID` | Frontend | Optional local override (client ID is fetched from `/api/auth/config`) | *(optional)* |
| `SESSION_SECRET` | Backend | Random secret for HMAC session token hashing | `change-me...` |
| `FEATURE_WORKSPACE` | Backend | Toggle workspace/auth routes (`false` keeps `/` only) | `true` |
| `DEBUG_SETUP` | Backend | Expose dev-only `/api/auth/setup-status` diagnostics | `true` (dev) |

## Setup: Google OAuth & PostgreSQL

1. **Google Cloud Console:** See [docs/GOOGLE_SETUP.md](docs/GOOGLE_SETUP.md). Add `GOOGLE_CLIENT_ID` in backend `.env` (single runtime source of truth served by `GET /api/auth/config`), and add `http://localhost:5173`, `http://127.0.0.1:5173`, and your Vercel domain under **Authorized JavaScript origins**.
2. **PostgreSQL (`DATABASE_URL`) & Migrations:**
   ```bash
   cd backend
   python -m venv .venv
   # Windows: .venv\Scripts\Activate.ps1   |   macOS/Linux: source .venv/bin/activate
   pip install -r requirements.txt
   alembic upgrade head
   uvicorn app.main:app --reload --port 8000
   ```
3. **Frontend (Vite):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
4. **Demo Sandbox Login:** Set `DEMO_LOGIN=true` in `.env` (keep `false` unless testing/demoing) to expose **Demo as Admin** and **Demo as Member** plus the header **Switch demo role** button inside the daily-reset sandbox workspace. See [docs/DECISIONS.md](docs/DECISIONS.md).

## Deployment (Render + Vercel Same-Site Cookies)

- **Backend (Render):** Defined in [render.yaml](render.yaml). Set `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `LLM_API_KEY`, `FRONTEND_URL=https://<your-app>.vercel.app`. Health endpoint `/health` checks DB connectivity (`db: ok|error`).
- **Frontend (Vercel):** [frontend/vercel.json](frontend/vercel.json) rewrites `/api/(.*)` and `/health` to the Render backend so `br_session` (`HttpOnly`, `SameSite=Lax`, `Secure`) and `br_csrf` work on the same origin without third-party cookie restrictions, and sets strict CSP + security headers.

## Verification, Load Test & Security Audits

- **Backend & RBAC tests:** `cd backend && pytest tests -v`
- **Frontend Vitest, Build & Playwright + axe-core E2E:** `cd frontend && npm test && npm run build && npm run test:e2e`
- **Concurrent boards load test (`backend/scripts/load_test.py`):** Verified locally with 4 concurrent boards × 20 create/move/read cycles (`240` HTTP operations, `0` errors, `6.30s` elapsed, `38.1 req/s`, `p50 = 94.34 ms`, `p95 = 207.27 ms` against local SQLite WAL).
- **Dependency audits:** `pip_audit` (`No known vulnerabilities found`) and `npm audit` (`0 vulnerabilities`). Git history secret scan found only test dummy strings (`gsk_test`, `xai-test-key`); no production keys committed.

## Tools & AI-Assistance Disclosure

- **Built with:** Google Antigravity coding assistant, FastAPI, Pydantic v2, SQLAlchemy 2.x, Alembic, PostgreSQL, React 19, Vite 6, `@dnd-kit`, Recharts, Playwright, and Vitest.
- **Runtime AI model support:** Configured via `LLM_PROVIDER` / `LLM_MODEL` (`.env.example` defaults to Groq `openai/gpt-oss-120b`, swappable to xAI Grok, Gemini, or OpenAI).

## Known Limitations

- Verbatim word-boundary verification intentionally downgrades paraphrased AI quotes to `Missing` to prevent silent assumptions.
- Vercel `/api/*` rewrites proxy HTTP requests cleanly; live WebSockets require direct `VITE_WS_URL` (pointing to Render) and otherwise automatically fall back to `/changes?since=` polling every 5 seconds.
- `/api/analyze` and `/api/recheck` are rate-limited (20 req/min/IP) and workspace mutations enforce CSRF tokens and rate limits via `slowapi`.
