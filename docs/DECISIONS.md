# BriefReady Architecture & Product Decisions

1. **Single Runtime Source of Truth for Google Client ID (`GET /api/auth/config`):**
   Vite only bundles `VITE_*` variables at build time, which caused `"unconfigured"` errors whenever only backend `GOOGLE_CLIENT_ID` was set or when `.env` lived at repo root. Exposing `GOOGLE_CLIENT_ID` through public `GET /api/auth/config` (`{ google_client_id, demo_login_enabled, workspace_enabled, debug_setup }`) guarantees frontend and backend never disagree on the OAuth audience, while keeping `VITE_GOOGLE_CLIENT_ID` as an optional local override.

2. **COOP & CSP Headers (`same-origin-allow-popups`):**
   Google Identity Services popups and `postMessage` frames require `Cross-Origin-Opener-Policy: same-origin-allow-popups` alongside CSP allowances for `https://accounts.google.com/gsi/client`, `https://accounts.google.com/gsi/`, and `https://accounts.google.com/gsi/style`. Both FastAPI middleware and `frontend/vercel.json` emit these headers cleanly.

3. **Zero-Config Demo Default & Silent Unconfigured State:**
   Google sign-in is strictly optional and appears only when `GOOGLE_CLIENT_ID` is configured. When unset, end users never see setup errors or warnings — only **Demo as Admin** and **Demo as Member** with the clear note *"Demo workspace: sample data, resets on restart."* Developers can still opt into diagnostic checks by setting `DEBUG_SETUP=true`.
   Likewise, when `DATABASE_URL` is unset, `main.py` defaults to SQLite, creates tables automatically on startup, and seeds the demo workspace if empty, removing Postgres/Alembic requirements from `render.yaml` while preserving Alembic support whenever `DATABASE_URL` is provided.

4. **Dual Demo Roles (`Demo as Admin` / `Demo as Member`) + Server-Enforced RBAC:**
   A single Admin demo hid every role boundary. `POST /api/auth/demo` now accepts `{ "role": "admin" | "member" }` and creates separate server-side httpOnly sessions inside one daily-resetting sandbox workspace (`Demo Agency Workspace (DEMO)`). Role badges (`Admin` violet / `Member` teal), demo role banners, `"Switch demo role"`, distinct Admin vs Member navigation, `"What can I do?"` role cards, and `"Admins only"` tooltips make RBAC visible in the UI while every endpoint enforces permissions strictly on the server via `permissions.py`.

5. **Feature Flag Isolation (`FEATURE_WORKSPACE`):**
   Setting `FEATURE_WORKSPACE=false` disables workspace/auth-protected routes cleanly (`404`) while preserving the zero-storage anonymous Brief Analyzer at `/`.
