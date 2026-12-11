# BriefReady

Turn messy client project requests into a verified, editable project brief — separating **Confirmed** facts, **Unclear** phrasing, and **Missing** decisions without ever presenting an assumption as a fact.

> **Core rule:** The AI only *proposes*. Plain deterministic code *verifies* quotes against the original text. Any unconfirmed field reads `To be confirmed`.

## Repo Structure

```text
backend/
  app/
    main.py          # FastAPI app, CORS, rate limiting, /api/analyze & /api/recheck
    models.py        # Pydantic v2 schemas
    llm.py           # Single-function LLM adapter: call_llm(system, user) -> str
    prompts.py       # Delimited prompts & JSON schema rules
    verify.py        # Quote normalisation & strict substring verification
    brief.py         # Deterministic brief & checklist builder (no AI)
    vague_words.py   # Rule-based vague-term scanner
  tests/
    test_verify.py
    test_brief.py
    test_api.py
    samples.json
frontend/
  src/
    App.jsx
    api.js
    styles.css
    components/
```

## Running Locally

### Backend

```bash
cd backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

## Architecture & Documentation

*(To be completed in Phase 6: architecture diagram, tools used, AI-assistance disclosure, deployment steps for Render + Vercel, and known limitations.)*
