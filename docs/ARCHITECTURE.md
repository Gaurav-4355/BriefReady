# BriefReady Architecture

BriefReady consists of two strictly separated modes sharing a FastAPI backend and React (Vite) frontend:

1. **Anonymous Brief Verifier (`/`)** — zero login, zero database writes, zero server-side storage or request-text logging.
2. **Team Workspace & Kanban Module (`/workspace`, `/invite`)** — opt-in Google Sign-In, PostgreSQL persistence, central RBAC permissions, real-time WebSocket project boards, admin-approved Brief-to-Tasks conversion, recorded-activity metrics, and GDPR-style export/deletion.

---

## 1. Core Brief Verification Flow (AI Proposes, Code Verifies)

```mermaid
flowchart LR
    U[User pastes client request] --> C[Client Vagueness Scanner]
    U --> API[POST /api/analyze]
    API --> LLM[llm.py: call_llm]
    LLM -->|JSON proposal| P[models.py: Pydantic v2]
    P -->|Invalid JSON: 1 retry| LLM
    P --> V[verify.py: word-boundary quotes + fact check + vague_words.py + std decisions]
    V -->|Verified Confirmed only| B[brief.py: Deterministic Brief & Readiness]
    V -->|Unclear/Missing| Q[Questions + VerificationReport]
    B --> UI[Two-Panel React UI]
    Q --> UI
```

### What AI Does vs. What Deterministic Code Does

| Responsibility | AI (`llm.py` + `prompts.py`) | Deterministic Code (`verify.py`, `vague_words.py`, `brief.py`, `scope_guard.py`) |
| --- | --- | --- |
| Candidate extraction | Proposes points (`Confirmed` / `Unclear` / `Missing`), candidate quotes, and suggested question choices | Re-normalises text (lowercase, collapsed whitespace, straight quotes) and checks word-boundary quote existence |
| Fact consistency | Writes short summary `point` text | Extracts numbers, currencies, percentages, dates, URLs, and hex colours from `point`; downgrades to `Missing` if absent from quote |
| Vague-word detection | May flag vague words | Scans deterministically against `vague_words.py` (works even when LLM is offline) |
| Brief & readiness | Never touches final brief | Builds fixed 8-field brief (`"To be confirmed"` fallback), readiness score `0–100`, checklist, and Verification Report counters |

---

## 2. Team Workspace, Auth, RBAC & Real-Time Kanban Architecture

```mermaid
flowchart TD
    B[Browser /workspace] -->|Same-origin /api/* via Vercel proxy| FAPI[FastAPI Backend]
    GIS[Google Identity Services ID Token] -->|POST /api/auth/google| AUTH[auth.py: verify_oauth2_token]
    AUTH -->|SHA-256 hashed br_session + br_csrf| DB[(PostgreSQL / SQLite)]
    FAPI -->|Cookie + X-CSRF-Token| RBAC[permissions.py: WorkspaceContext / ProjectContext]
    RBAC -->|Admin / Member checks| WSR[workspaces.py / kanban.py / brief_tasks.py / metrics.py / privacy.py]
    WSR --> DB
    WSR -->|notify_project| WS[realtime.py: WebSocket /ws/projects/id]
    WS -->|Live updates & presence| B
    B -->|Fallback on WS drop| POLL[GET /api/projects/id/changes?since=]
```

### Security & Privacy Boundaries

- **Anonymous `/` route**: Stores nothing on the server; pasted text is never logged.
- **Workspace demo mode (`/workspace`)**: Uses a temporary local SQLite database by default (when `DATABASE_URL` is unset) that creates tables on startup, seeds sample demo data when empty, and resets on restart. PostgreSQL (`DATABASE_URL` + Alembic) is optional when configured.
- **Optional Google Sign-In**: Google button is shown only when `GOOGLE_CLIENT_ID` is configured; otherwise **Demo as Admin** and **Demo as Member** sessions are offered.
- **Consent-gated brief persistence**: Signed-in users can save a verified brief to a workspace via `POST /api/workspaces/{id}/projects/from-brief` ONLY when `consent_stored_text=true`.
- **Admin approval gate**: `POST /api/projects/{id}/task-suggestions/generate` creates `pending_approval` rows ONLY from code-verified `Confirmed` points (`Unclear`/`Missing` become `Waiting for client` cards). Cards become live board items only after `POST /api/projects/{id}/task-suggestions/approve` succeeds for a workspace admin.
- **Audit trail**: Role changes, invites, project deletions, workspace deletions, and account deletions append to `audit_log`; card mutations append to `activity_log`.
