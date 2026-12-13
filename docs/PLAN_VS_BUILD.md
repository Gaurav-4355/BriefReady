# Plan vs. Build Status

| Planned Capability | Status | Proof in Repository |
| --- | --- | --- |
| Two-panel UI: pasted request beside Review / Questions / Brief | **Done** | `frontend/src/App.jsx`, `frontend/src/components/HighlightedRequest.jsx` |
| Confirmed / Unclear / Missing labels with verbatim verified quotes | **Done** | `backend/app/verify.py`, `backend/tests/test_verify.py`, `backend/tests/test_hardening.py` |
| Deterministic vague-word scanner & live vagueness meter | **Done** | `backend/app/vague_words.py`, `frontend/src/utils/vagueScanner.js` |
| Verification Report & Fact-consistency downgrade counters | **Done** | `backend/app/verify.py::verify_with_report`, `backend/tests/test_task3.py` |
| Prioritised client questions & quick-pick Confirm (`user_confirmed`) | **Done** | `frontend/src/components/QuestionsTab.jsx`, `backend/tests/test_hardening.py` |
| Client-answer re-check loop + before/after change log | **Done** | `POST /api/recheck`, `backend/tests/test_change_log.py` |
| Editable 8-field Brief, `"To be confirmed"` fallback, Done/Pending checklist | **Done** | `backend/app/brief.py`, `frontend/src/components/BriefChecklistTab.jsx` |
| Privacy-preserving `/client` URL-fragment Answer Page + Message Composer | **Done** | `frontend/src/components/ClientAnswerPage.jsx`, `frontend/tests/unit/task5.test.jsx` |
| Scope-creep guard (`Change request check` tab) | **Done** | `backend/app/scope_guard.py`, `frontend/src/components/ScopeGuardTab.jsx` |
| Zero server storage in anonymous mode & AI disclosure | **Done** | `frontend/src/App.jsx`, `frontend/src/components/PrivacyPanel.jsx` |
| Team task split with admin approval (Workspaces, RBAC, Kanban, Real-time WS, Brief→Tasks, Metrics Dashboard) | **Done** | `backend/app/routers/{auth,workspaces,kanban,brief_tasks,metrics,privacy}.py`, `frontend/src/components/{WorkspaceShell,BoardWorkspace,MetricsDashboard,PrivacyPanel}.jsx` |
| Multi-file E2E, RBAC matrix, CI workflow & security audits | **Done** | `.github/workflows/ci.yml`, `backend/tests/test_rbac.py`, `frontend/tests/e2e/{main-flow,board-flow}.spec.js` |
