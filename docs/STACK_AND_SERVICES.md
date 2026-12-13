# Stack and Services

## External Services & AI Models

| Service | Purpose | Configuration / Notes |
| --- | --- | --- |
| Configured LLM API (`backend/app/llm.py`) | Proposes brief points, client questions, scope classification, and verified-point task breakdowns | Default `.env.example`: `LLM_PROVIDER=groq`, `LLM_MODEL=openai/gpt-oss-120b`. Also supports `grok`, `gemini`, `openai`, plus Demo Mode fallback (`FEATURE_DEMO_MODE=true`). |
| Google Identity Services | Optional OAuth ID-token sign-in for team workspaces (enabled only when `GOOGLE_CLIENT_ID` is set) | Verified server-side via `google-auth` (`GOOGLE_CLIENT_ID`). Hidden when unconfigured. |
| SQLite (default) / PostgreSQL (optional) | Demo workspace defaults to temporary local SQLite (resets on restart); PostgreSQL (`DATABASE_URL` + Alembic) supported optionally | Anonymous `/` analyzer stores nothing on the server. |
| Render | Hosts the Python FastAPI backend + WebSockets | `render.yaml` |
| Vercel | Hosts the React SPA and proxies `/api/*` + `/health` same-site | `frontend/vercel.json` |

## Datasets & Test Fixtures
- **External training/eval datasets:** None.
- **Self-authored fixtures:** `backend/tests/samples.json` (10 sample requests) and `backend/eval/gold.json` (20 evaluation requests), written directly for BriefReady verification benchmarks (`docs/EVAL.md`).
- **Boilerplate:** Hand-configured React + Vite repository (no third-party SaaS template).

## Backend Libraries (`backend/requirements.txt` & `.venv`)

| Library | Requirement Spec | Verified Installed Version | Role |
| --- | --- | --- | --- |
| `fastapi` | `>=0.115.0` | `0.167.0` | API routing, validation, WebSockets |
| `uvicorn[standard]` | `>=0.32.0` | `0.56.0` | ASGI server |
| `pydantic` | `>=2.9.0,<3.0.0` | `2.14.4` | Strict schema validation |
| `slowapi` | `>=0.1.9` | `0.1.10` | IP rate limiting |
| `python-dotenv` | `>=1.0.1` | `1.2.4` | `.env` configuration |
| `httpx` | `>=0.28.0` | `0.29.0` | LLM HTTP adapter, TestClient, load script |
| `sqlalchemy` | `>=2.0.35` | `2.1.10` | ORM & engine pooling |
| `alembic` | `>=1.14.0` | `1.20.1` | Schema migrations (`0001_initial`, `0002_kanban`) |
| `psycopg[binary]` | `>=3.2.0` | `3.3.10` | PostgreSQL driver |
| `google-auth` | `>=2.36.0` | `2.63.5` | Google ID token verification |
| `pytest` | `>=8.3.0` | `9.2.0` | Backend test suite |

## Frontend Libraries (`frontend/package.json`)

| Library | Version Spec | Role |
| --- | --- | --- |
| `react` / `react-dom` | `^19.0.0` | UI framework |
| `@dnd-kit/core` | `^6.3.1` | Pointer & keyboard drag-and-drop |
| `@dnd-kit/sortable` | `^10.0.0` | Vertical card sorting inside columns |
| `@dnd-kit/utilities` | `^3.2.2` | Drag transform CSS helpers |
| `recharts` | `^3.11.3` | Recorded-activity bar/line charts |
| `vite` / `@vitejs/plugin-react` | `^6.0.0` / `^4.3.4` | Bundler & dev server |
| `vitest` / `@testing-library/react` / `jsdom` | `^5.1.2` / `^16.3.3` / `^29.1.1` | Frontend unit tests |
| `@playwright/test` / `@axe-core/playwright` | `^1.66.0` / `^4.14.1` | End-to-end & accessibility checks |
