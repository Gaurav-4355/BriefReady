# Technical Decisions

## 1. Exact Word-Boundary Quote & Fact-Consistency Verification
- **Decision:** Every AI-proposed `Confirmed` or `Unclear` quote must exist on word boundaries (`verify.py::quote_in_text`) inside the actual pasted request or client answers, and every number/currency/date/URL/hex colour in the AI summary must also exist in its quote (`check_fact_consistency`).
- **Trade-off:** Legitimate paraphrases that omit exact phrases are downgraded to `Missing` (`unverified=True`), trading recall of paraphrased claims for zero hallucinated facts entering the confirmed brief.

## 2. Deterministic Brief & Readiness Builder (No AI in `brief.py`)
- **Decision:** `brief.py` builds the 8 fixed fields, checklist, and `0–100` readiness score strictly from verified `Confirmed` points and defaults unresolved fields to `"To be confirmed"`.
- **Trade-off:** Output phrasing stays close to the client's literal wording rather than polished marketing prose, keeping accountability and evidence traceable.

## 3. PostgreSQL (`DATABASE_URL`) for the Workspace Module, Zero Storage for Anonymous `/`
- **Decision:** SQLAlchemy 2.x + Alembic manage relational workspace entities (`users`, `sessions`, `workspaces`, `memberships`, `invites`, `projects`, `tasks`, `task_checklist_items`, `comments`, `time_entries`, `activity_log`, `audit_log`), while anonymous `/` stays stateless. Tests use isolated in-memory SQLite (`conftest.py`).
- **Trade-off:** Relational foreign keys and cascade deletes enforce RBAC and time-entry overlap integrity at the storage boundary, at the cost of maintaining `StringListType` dialect compatibility between PostgreSQL `ARRAY(Text)` and SQLite JSON text.

## 4. Server-Side Hashed Sessions + Double-Submit CSRF
- **Decision:** `POST /api/auth/google` verifies the Google ID token (`google-auth`), stores SHA-256(`raw_token`) in `sessions`, sets an `HttpOnly`, `SameSite=Lax`, `Secure` (HTTPS) `br_session` cookie, and pairs it with a `br_csrf` cookie + `X-CSRF-Token` header on all mutations.
- **Trade-off:** Every authenticated request requires a lightweight DB lookup instead of stateless JWTs, enabling immediate server-side revocation (`logout`, `logout-all`, cascade account delete).

## 5. Same-Site Vercel `/api/*` Rewrite Proxy
- **Decision:** `frontend/vercel.json` rewrites `/api/(.*)` and `/health` to the Render backend so cookies remain same-site without third-party cookie blocking.
- **Trade-off:** Static assets and API calls share the Vercel origin, while live WebSockets bypass HTTP rewrites via `VITE_WS_URL` and automatically fall back to `GET /api/projects/{id}/changes?since=` polling when unavailable.

## 6. Fractional Task Ordering (`Float` Positions) & Optimistic Concurrency
- **Decision:** `Task.position` uses floating-point midpoints (`(prev + next) / 2.0`), so moving or reordering a card updates only a single task row, guarded by `Task.version` (`409 Conflict` on stale updates).
- **Trade-off:** Extremely deep consecutive midpoints within the same gap would eventually lose float precision (reversible later with sparse reindexing), avoiding multi-row lock contention today.

## 7. WebSockets with Automatic Polling Fallback
- **Decision:** `realtime.py` authenticates `/ws/projects/{project_id}` from the `br_session` cookie and broadcasts board events and presence, while `BoardWorkspace.jsx` reconnects with exponential backoff and falls back to `/changes?since=` polling on disconnect/error.
- **Trade-off:** Reconnect backoff adds a short polling delay on constrained proxies, guaranteeing board consistency without silent failures.
