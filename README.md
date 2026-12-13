# BriefReady

Turn messy client project requests into a verified, editable project brief — separating **Confirmed** facts, **Unclear** phrasing, and **Missing** decisions without ever presenting an assumption as a fact.

> **Core rule:** The AI only *proposes*. Plain deterministic code *verifies* quotes against the original text. Any unconfirmed field reads `To be confirmed`.

## Architecture

```text
Client Request ──▶ FastAPI (/api/analyze) ──▶ llm.py (xAI Grok API)
                                                  │ JSON proposal
                                                  ▼
                 brief.py (no AI) ◀── verify.py (quote & vague-word check)
                       │
                       ▼
          Verified Points + Questions + Brief + Checklist
```

- **Verification (`backend/app/verify.py`)**: Normalises text (lowercase, collapsed whitespace, unified straight/curly quotes) and checks that every `Confirmed` or `Unclear` quote exists verbatim in `request_text` (or `client_answers_text` for `source="client_answer"`). Unverified points are downgraded to `Missing` with `unverified=True` and a warning.
- **Rule-based Vague Scanner (`backend/app/vague_words.py`)**: Scans the request deterministically for terms like `modern`, `simple`, `quickly`, `ASAP`, `clean`, and `user-friendly`, adding any missed terms even if the LLM is unavailable.
- **Deterministic Brief Builder (`backend/app/brief.py`)**: Populates the 8 fixed brief fields strictly from verified `Confirmed` points and defaults every unconfirmed field to `To be confirmed`.

## Repo Structure

```text
backend/
  app/
    main.py          # FastAPI app, CORS, slowapi rate limit (20/min), /api/analyze & /api/recheck
    models.py        # Pydantic v2 schemas
    llm.py           # Single-function LLM adapter: call_llm(system, user) -> str (default: Grok)
    prompts.py       # Delimited prompts & JSON schema rules
    verify.py        # Quote normalisation & strict substring verification
    brief.py         # Deterministic brief & checklist builder (no AI)
    vague_words.py   # Rule-based vague-term scanner
  tests/
    test_verify.py
    test_brief.py
    test_api.py
    samples.json     # 10 test requests (vague, detailed, Hinglish, prompt injection, etc.)
frontend/
  src/
    App.jsx
    api.js
    styles.css
    components/
      HighlightedRequest.jsx
      ReviewTab.jsx
      QuestionsTab.jsx
      BriefChecklistTab.jsx
```

## Running Locally

### 1. Configure Environment

Copy `.env.example` to `.env` in the repository root (or inside `backend/`) and add your Groq API key:

```env
LLM_PROVIDER=groq
LLM_API_KEY=your-groq-api-key
LLM_MODEL=openai/gpt-oss-120b
FRONTEND_URL=http://localhost:5173
VITE_API_URL=http://localhost:8000
```

*(To swap providers, change `LLM_PROVIDER` to `grok`, `gemini`, or `openai` and update `LLM_MODEL` and `LLM_API_KEY`.)*

### 2. Backend

```bash
cd backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Run backend tests:

```bash
cd backend
pytest tests -v
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

## Deployment (Render + Vercel)

Deployment manifests are included ([render.yaml](render.yaml) and [frontend/vercel.json](frontend/vercel.json)).

1. **Push this repo to GitHub** (`.env` is gitignored so your API key stays private).
2. **Backend (Render Web Service / Blueprint)**:
   - Connect the GitHub repo in Render (Blueprint uses `render.yaml`, or configure manually):
   - Root Directory: `backend`
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Health Check Path: `/health`
   - Env Vars: `PYTHON_VERSION=3.12.8`, `LLM_PROVIDER=groq`, `LLM_MODEL=openai/gpt-oss-120b`, `LLM_API_KEY=<your-key>`, `FRONTEND_URL=https://<your-vercel-app>.vercel.app`
3. **Frontend (Vercel)**:
   - Import the GitHub repo in Vercel with Root Directory set to `frontend` (`vercel.json` handles Vite build & SPA rewrites).
   - Env Var: `VITE_API_URL=https://<your-render-service>.onrender.com`
   - Redeploy once after setting `VITE_API_URL`, and make sure Render's `FRONTEND_URL` matches your exact Vercel URL (`https://...`).

## Evaluation & Verification

See [docs/EVAL.md](docs/EVAL.md) for real evaluation results from `backend/eval/run_eval.py` across 20 gold requests (`backend/eval/gold.json`).

## Feature Flags

All enhancement features default to `true` and can be toggled off via environment variables in `.env` (or `VITE_FEATURE_*` on the frontend):
- `FEATURE_VERIFICATION_REPORT`, `FEATURE_NEEDS_REVIEW_BADGE`, `FEATURE_LIVE_VAGUENESS_METER`, `FEATURE_WHY_LABEL`, `FEATURE_READINESS_SCORE`
- `FEATURE_SCOPE_GUARD` (Change request check tab + `/api/scope-check`)
- `FEATURE_EMAIL_CLEANER`, `FEATURE_CLIENT_ANSWER_PAGE` (`/client` URL-fragment reply page), `FEATURE_MESSAGE_COMPOSER`, `FEATURE_CHANGE_LOG`
- `FEATURE_DEMO_MODE` (`Demo mode: sample analysis, not live AI` for built-in samples when no key is available)

## Tools Used & AI-Assistance Disclosure

- **Stack**: React (Vite), FastAPI, Pydantic v2, slowapi, httpx, pytest, Groq / xAI Grok / Gemini / OpenAI-compatible LLM adapter (`backend/app/llm.py`).
- **AI-Assistance Disclosure**: Built with coding assistance from an AI coding agent; all verification logic, schemas, and UI workflows were tested via pytest and local server runs.

## Known Limitations

- No database or user accounts: drafts persist only in browser `localStorage`.
- Exact quote verification requires quotes to match the wording in the request or client reply (modulo case, whitespace, and quote punctuation). Paraphrased quotes are intentionally downgraded to `Missing` to prevent hallucinated assumptions.
- Rate limited to 20 requests/minute per IP on `/api/analyze` and `/api/recheck`.
