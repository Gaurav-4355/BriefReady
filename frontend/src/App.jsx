import { useEffect, useId, useMemo, useRef, useState } from "react";
import { analyzeRequest, checkHealth, checkScopeChange, recheckRequest } from "./api.js";
import BriefChecklistTab from "./components/BriefChecklistTab.jsx";
import BriefSaveModal from "./components/BriefSaveModal.jsx";
import ClientAnswerPage from "./components/ClientAnswerPage.jsx";
import GoogleSignInButton from "./components/GoogleSignInButton.jsx";
import HighlightedRequest from "./components/HighlightedRequest.jsx";
import InviteAcceptPage from "./components/InviteAcceptPage.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";
import QuestionsTab from "./components/QuestionsTab.jsx";
import ReviewTab from "./components/ReviewTab.jsx";
import ScopeGuardTab from "./components/ScopeGuardTab.jsx";
import UserMenu from "./components/UserMenu.jsx";
import WorkspaceShell from "./components/WorkspaceShell.jsx";
import { ThemeToggle } from "./components/ui/UiPrimitives.jsx";
import { useAuth } from "./context/AuthContext.jsx";
import { cleanEmailOrChat } from "./utils/emailCleaner.js";
import { buildVaguePreviewSegments, scanVagueWords } from "./utils/vagueScanner.js";

const STORAGE_KEY = "briefready_draft_v1";

const SAMPLE_REQUESTS = [
  {
    id: "vague",
    label: "1. Vague website request",
    text: "Build a modern website quickly.",
  },
  {
    id: "detailed",
    label: "2. Detailed dental clinic RFP",
    text: "We need a 5-page marketing website for our dental clinic (Home, About, Services, Pricing, Contact). Include an online appointment booking form and Google Maps embed. Style should match our teal-and-white brand palette (#14B8A6). Our team will provide all copy and photos by May 1. Launch deadline is May 20. Budget is $3,500. Definition of done: deployed to Vercel with Lighthouse mobile score above 90.",
  },
  {
    id: "hinglish",
    label: "3. Hinglish e-commerce request",
    text: "Bhai ek simple ecommerce app chahiye next Friday tak, clean UI rakhna, UPI payment aur WhatsApp order button dal dena. Budget around 25k INR hai, product photos hum bhej denge.",
  },
];

const DEFAULT_BRIEF = [
  { field: "Deliverable", value: "To be confirmed", from_point_id: null, quote: null },
  { field: "Scope / pages", value: "To be confirmed", from_point_id: null, quote: null },
  { field: "Features", value: "To be confirmed", from_point_id: null, quote: null },
  { field: "Style", value: "To be confirmed", from_point_id: null, quote: null },
  { field: "Deadline", value: "To be confirmed", from_point_id: null, quote: null },
  { field: "Content provided by", value: "To be confirmed", from_point_id: null, quote: null },
  { field: "Budget", value: "To be confirmed", from_point_id: null, quote: null },
  { field: "Definition of done", value: "To be confirmed", from_point_id: null, quote: null },
];

const BRIEF_FIELD_SPEC = [
  { field: "Deliverable", categories: ["deliverable"] },
  { field: "Scope / pages", categories: ["constraint"] },
  { field: "Features", categories: ["feature"] },
  { field: "Style", categories: ["style"] },
  { field: "Deadline", categories: ["date"] },
  { field: "Content provided by", categories: ["content", "responsibility"] },
  { field: "Budget", categories: ["budget"] },
  { field: "Definition of done", categories: ["done_definition"] },
];

const LOADING_STAGES = [
  "Analysing request...",
  "Verifying quotes...",
  "Building brief...",
];

const BASE_TABS = [
  { id: "review", label: "Review" },
  { id: "questions", label: "Questions" },
  { id: "brief", label: "Brief & Checklist" },
  { id: "scope", label: "Change request check" },
];

function buildBriefFromPoints(points) {
  const confirmed = (points || []).filter(
    (p) =>
      p.label === "Confirmed" &&
      !p.unverified &&
      (p.source === "user_confirmed" ? Boolean(p.point?.trim()) : Boolean(p.quote?.trim()))
  );

  return BRIEF_FIELD_SPEC.map(({ field, categories }) => {
    const matches = confirmed.filter((p) => categories.includes(p.category));
    if (matches.length === 0) {
      return { field, value: "To be confirmed", from_point_id: null, quote: null };
    }
    const texts = [];
    const quotes = [];
    for (const item of matches) {
      const t = (item.point || "").trim();
      if (t && !texts.includes(t)) texts.push(t);
      const q = (item.quote || "").trim();
      if (q && !quotes.includes(q)) quotes.push(q);
    }
    return {
      field,
      value: texts.length > 0 ? texts.join("; ") : "To be confirmed",
      from_point_id: texts.length > 0 ? matches[0].id : null,
      quote: quotes.length > 0 ? quotes.join("; ") : null,
    };
  });
}

const FIELD_WEIGHTS = {
  Deliverable: 20,
  "Scope / pages": 15,
  Features: 15,
  Budget: 15,
  Deadline: 15,
  "Content provided by": 10,
  Style: 5,
  "Definition of done": 5,
};

function computeClientReadiness(briefFields, vagueTerms, verificationReport) {
  let earned = 0;
  const breakdown = [];
  for (const item of briefFields || []) {
    const weight = FIELD_WEIGHTS[item.field] || 0;
    const confirmed = item.value?.trim() && item.value.trim() !== "To be confirmed";
    const pts = confirmed ? weight : 0;
    earned += pts;
    breakdown.push({ label: item.field, points: pts, max_points: weight });
  }
  const vaguePenalty = Math.min(15, (vagueTerms?.length || 0) * 3);
  const downgradeCount = verificationReport?.downgraded_to_missing || 0;
  const downgradePenalty = Math.min(15, downgradeCount * 5);
  if (vaguePenalty) {
    breakdown.push({ label: `Vague terms (${vagueTerms.length})`, points: -vaguePenalty, max_points: 0 });
  }
  if (downgradePenalty) {
    breakdown.push({ label: `Downgraded quotes (${downgradeCount})`, points: -downgradePenalty, max_points: 0 });
  }
  const score = Math.max(0, Math.min(100, earned - vaguePenalty - downgradePenalty));
  return {
    score,
    status: score >= 75 ? "Ready to start" : "Ask the client first",
    formula:
      "Sum of confirmed field weights (Deliverable 20, Scope 15, Features 15, Budget 15, Deadline 15, Content 10, Style 5, Done 5 = 100), minus 3 pts per vague term (max -15) and 5 pts per unverified downgrade (max -15). Score >= 75: Ready to start.",
    breakdown,
  };
}

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function WorkspaceHeaderSubtitle() {
  const { activeWorkspace } = useAuth();
  if (activeWorkspace?.name) {
    return (
      <p className="brand-tagline">
        Active workspace: <strong>{activeWorkspace.name}</strong> ({activeWorkspace.my_role === "admin" ? "Admin" : "Member"})
      </p>
    );
  }
  return <p className="brand-tagline">Verified project briefs to team boards.</p>;
}

export default function App() {
  const [pathname, setPathname] = useState(() =>
    typeof window !== "undefined" ? window.location.pathname.replace(/\/+$/, "") || "/" : "/"
  );

  useEffect(() => {
    const onPop = () => {
      setPathname(window.location.pathname.replace(/\/+$/, "") || "/");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (nextPath) => {
    if (typeof window !== "undefined" && window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
      setPathname(nextPath.replace(/\/+$/, "") || "/");
    }
  };

  const [workspaceTarget, setWorkspaceTarget] = useState({ workspaceId: null, projectId: "" });

  if (pathname === "/client" && import.meta.env.VITE_FEATURE_CLIENT_ANSWER_PAGE !== "false") {
    return <ClientAnswerPage />;
  }

  if (pathname.startsWith("/workspace") || pathname.startsWith("/invite")) {
    const isInviteRoute = pathname.startsWith("/invite");
    return (
      <div className="app-shell">
        <header className="topbar">
          <div className="brand-group">
            <span className="brand-mark" aria-hidden="true">
              BR
            </span>
            <div>
              <h1 className="brand-title">BriefReady Workspaces</h1>
              <WorkspaceHeaderSubtitle />
            </div>
          </div>
          <div className="topbar-actions">
            <ThemeToggle />
            <UserMenu onOpenBrief={() => navigate("/")} />
          </div>
        </header>
        <main>
          <ProtectedRoute onBackToAnonymous={() => navigate("/")}>
            {isInviteRoute ? (
              <InviteAcceptPage
                onAccepted={() => navigate("/workspace")}
                onCancel={() => navigate("/workspace")}
              />
            ) : (
              <WorkspaceShell
                initialWorkspaceId={workspaceTarget.workspaceId}
                initialProjectId={workspaceTarget.projectId}
                onBackToBrief={() => navigate("/")}
              />
            )}
          </ProtectedRoute>
        </main>
      </div>
    );
  }

  return (
    <BriefReadyWorkspace
      onOpenWorkspace={(target) => {
        if (target && target.workspaceId) {
          setWorkspaceTarget(target);
        }
        navigate("/workspace");
      }}
    />
  );
}

function BriefReadyWorkspace({ onOpenWorkspace }) {
  const { user, demoLoginEnabled, signInDemo } = useAuth();
  const saved = useRef(loadSavedState()).current;

  const [requestText, setRequestText] = useState(saved?.requestText || "");
  const [clientAnswersText, setClientAnswersText] = useState(saved?.clientAnswersText || "");
  const [analysis, setAnalysis] = useState(saved?.analysis || null);
  const [round, setRound] = useState(saved?.round || 1);
  const [analysisSeq, setAnalysisSeq] = useState(0);
  const [activeTab, setActiveTab] = useState(saved?.activeTab || "review");
  const [isEditingRequest, setIsEditingRequest] = useState(!saved?.analysis);

  const [cleanedBackup, setCleanedBackup] = useState(null); // { original, removedLines }
  const [showRemovedLines, setShowRemovedLines] = useState(false);

  const [loadingMode, setLoadingMode] = useState(null); // null | "analyze" | "recheck" | "scope"
  const [scopeResult, setScopeResult] = useState(null);
  const [loadingStageIndex, setLoadingStageIndex] = useState(0);
  const [lastAction, setLastAction] = useState(null); // "analyze" | "recheck" | null

  const [requestError, setRequestError] = useState("");
  const [recheckError, setRecheckError] = useState("");
  const [apiError, setApiError] = useState("");
  const [serverState, setServerState] = useState("checking"); // "checking" | "waking" | "ready" | "offline"
  const [toastMessage, setToastMessage] = useState("");
  const [selectedSampleId, setSelectedSampleId] = useState("");
  const [saveModalOpen, setSaveModalOpen] = useState(false);

  const requestTextareaRef = useRef(null);
  const recheckTextareaRef = useRef(null);
  const tabRefs = useRef([]);
  const toastTimerRef = useRef(null);

  const baseId = useId();

  const pingServer = async () => {
    setServerState("checking");
    const slowTimer = setTimeout(() => {
      setServerState((prev) => (prev === "checking" ? "waking" : prev));
    }, 1000);
    try {
      await checkHealth();
      setServerState("ready");
    } catch {
      setServerState("offline");
    } finally {
      clearTimeout(slowTimer);
    }
  };

  useEffect(() => {
    pingServer();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          requestText,
          clientAnswersText,
          analysis,
          round,
          activeTab,
        })
      );
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }, [requestText, clientAnswersText, analysis, round, activeTab]);

  useEffect(() => {
    if (!loadingMode) {
      setLoadingStageIndex(0);
      return undefined;
    }
    const timer = setInterval(() => {
      setLoadingStageIndex((prev) => (prev < LOADING_STAGES.length - 1 ? prev + 1 : prev));
    }, 900);
    return () => clearInterval(timer);
  }, [loadingMode]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = (msg) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage("");
    }, 2800);
  };

  const points = analysis?.points || [];
  const vagueTerms = analysis?.vague_terms || [];
  const questions = analysis?.questions || [];
  const brief = analysis?.brief || DEFAULT_BRIEF;
  const checklist = analysis?.checklist || [];
  const warnings = analysis?.warnings || [];
  const features = analysis?.features || {};
  const verificationReport = analysis?.verification_report || null;
  const readiness = analysis?.readiness || null;
  const changeLog = analysis?.change_log || [];
  const resolvedCount = analysis?.resolved_count || 0;
  const openCount = analysis?.open_count || 0;

  const showEmailCleaner =
    import.meta.env.VITE_FEATURE_EMAIL_CLEANER !== "false" &&
    features.FEATURE_EMAIL_CLEANER !== false;

  const emailCleanPreview = useMemo(
    () => (showEmailCleaner ? cleanEmailOrChat(requestText) : { wasCleaned: false, removedLines: [] }),
    [requestText, showEmailCleaner]
  );

  const liveVagueMatches = useMemo(() => scanVagueWords(requestText), [requestText]);
  const liveVagueSegments = useMemo(
    () => buildVaguePreviewSegments(requestText, liveVagueMatches),
    [requestText, liveVagueMatches]
  );
  const showVaguenessMeter =
    import.meta.env.VITE_FEATURE_LIVE_VAGUENESS_METER !== "false" &&
    features.FEATURE_LIVE_VAGUENESS_METER !== false;
  const showScopeGuard =
    import.meta.env.VITE_FEATURE_SCOPE_GUARD !== "false" &&
    features.FEATURE_SCOPE_GUARD !== false;

  const visibleTabs = useMemo(
    () => (showScopeGuard ? BASE_TABS : BASE_TABS.filter((t) => t.id !== "scope")),
    [showScopeGuard]
  );

  const openQuestionsCount = questions.filter((q) => {
    const linked = points.find((p) => p.id === q.point_id);
    return !linked || linked.label !== "Confirmed";
  }).length;

  const runAnalyze = async () => {
    setApiError("");
    const trimmed = requestText.trim();
    if (trimmed.length < 5) {
      setRequestError("Please paste at least 5 characters of a client project request.");
      requestTextareaRef.current?.focus();
      return;
    }
    if (requestText.length > 6000) {
      setRequestError("Request text must be 6,000 characters or fewer.");
      requestTextareaRef.current?.focus();
      return;
    }

    setRequestError("");
    setLastAction("analyze");
    setLoadingStageIndex(0);
    setLoadingMode("analyze");
    try {
      const result = await analyzeRequest(requestText);
      setAnalysis(result);
      setRound(1);
      setScopeResult(null);
      setAnalysisSeq((n) => n + 1);
      setIsEditingRequest(false);
      setActiveTab("review");
      showToast("Analysis complete — quotes verified.");
    } catch (err) {
      setApiError(err.message || "Failed to analyze request.");
    } finally {
      setLoadingMode(null);
    }
  };

  const handleAnalyzeSubmit = async (e) => {
    e.preventDefault();
    await runAnalyze();
  };

  const runRecheck = async () => {
    setApiError("");
    if (!analysis) return;

    const trimmedAnswers = clientAnswersText.trim();
    if (!trimmedAnswers) {
      setRecheckError("Paste the client's reply before clicking Re-check.");
      recheckTextareaRef.current?.focus();
      return;
    }
    if (clientAnswersText.length > 6000) {
      setRecheckError("Client reply must be 6,000 characters or fewer.");
      recheckTextareaRef.current?.focus();
      return;
    }

    setRecheckError("");
    setLastAction("recheck");
    setLoadingStageIndex(0);
    setLoadingMode("recheck");
    try {
      const result = await recheckRequest(requestText, clientAnswersText, points);
      const prevDoneTexts = new Set(
        (analysis?.checklist || [])
          .filter((item) => item.done)
          .map((item) => item.text.toLowerCase())
      );
      const mergedChecklist = (result.checklist || []).map((item) => ({
        ...item,
        done: prevDoneTexts.has(item.text.toLowerCase()),
      }));
      setAnalysis({ ...result, checklist: mergedChecklist });
      setRound((r) => r + 1);
      setAnalysisSeq((n) => n + 1);
      showToast("Re-check complete — client answers verified.");
    } catch (err) {
      setApiError(err.message || "Failed to re-check client answers.");
    } finally {
      setLoadingMode(null);
    }
  };

  const handleRecheckSubmit = async (e) => {
    e.preventDefault();
    await runRecheck();
  };

  const handleConfirmAnswer = (pointId, answerText) => {
    setAnalysis((prev) => {
      if (!prev) return prev;

      let targetCategory = "other";
      const updatedPoints = prev.points.map((point) => {
        if (point.id !== pointId) return point;
        targetCategory = point.category;
        return {
          ...point,
          label: "Confirmed",
          point: answerText,
          source: "user_confirmed",
          quote: null,
          unverified: false,
          note: "Confirmed by you from Questions.",
        };
      });

      const rebuiltBrief = buildBriefFromPoints(updatedPoints);
      const affectedField = BRIEF_FIELD_SPEC.find((s) =>
        s.categories.includes(targetCategory)
      )?.field;

      // Preserve manual edits on unrelated fields while deterministically syncing the affected field.
      const updatedBrief = prev.brief.map((existingField) => {
        if (existingField.field !== affectedField) return existingField;
        const rebuiltMatch = rebuiltBrief.find((b) => b.field === existingField.field);
        return rebuiltMatch || existingField;
      });

      let updatedChecklist = prev.checklist;
      if (
        (targetCategory === "deliverable" || targetCategory === "feature") &&
        !prev.checklist.some((c) => c.text.toLowerCase() === answerText.toLowerCase())
      ) {
        updatedChecklist = [
          ...prev.checklist,
          { id: `chk-${Date.now()}`, text: answerText, done: false },
        ];
      }

      return {
        ...prev,
        points: updatedPoints,
        brief: updatedBrief,
        checklist: updatedChecklist,
        readiness:
          prev.features?.FEATURE_READINESS_SCORE !== false
            ? computeClientReadiness(
              updatedBrief,
              prev.vague_terms,
              prev.verification_report
            )
            : null,
      };
    });
    showToast("Answer confirmed and added to your brief.");
  };

  const handleEditBriefField = (fieldName, newValue) => {
    setAnalysis((prev) => {
      const base = prev || {
        points: [],
        vague_terms: [],
        questions: [],
        brief: DEFAULT_BRIEF,
        checklist: [],
        warnings: [],
      };
      const updatedBrief = base.brief.map((item) =>
        item.field === fieldName ? { ...item, value: newValue } : item
      );
      return {
        ...base,
        brief: updatedBrief,
        readiness:
          base.features?.FEATURE_READINESS_SCORE !== false
            ? computeClientReadiness(
              updatedBrief,
              base.vague_terms,
              base.verification_report
            )
            : null,
      };
    });
  };

  const handleToggleChecklist = (itemId) => {
    setAnalysis((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        checklist: prev.checklist.map((item) =>
          item.id === itemId ? { ...item, done: !item.done } : item
        ),
      };
    });
  };

  const handleAddChecklistItem = (text) => {
    setAnalysis((prev) => {
      const base = prev || {
        points: [],
        vague_terms: [],
        questions: [],
        brief: DEFAULT_BRIEF,
        checklist: [],
        warnings: [],
      };
      return {
        ...base,
        checklist: [
          ...base.checklist,
          { id: `chk-${Date.now()}`, text, done: false },
        ],
      };
    });
    showToast(`Added "${text}" to checklist.`);
  };

  const handleSampleChange = (e) => {
    const id = e.target.value;
    setSelectedSampleId(id);
    const chosen = SAMPLE_REQUESTS.find((s) => s.id === id);
    if (!chosen) return;
    setRequestText(chosen.text);
    setRequestError("");
    setIsEditingRequest(true);
    setTimeout(() => requestTextareaRef.current?.focus(), 0);
  };

  const handleRunScopeCheck = async (changeRequestText) => {
    setApiError("");
    setLoadingMode("scope");
    try {
      const result = await checkScopeChange(
        changeRequestText,
        requestText,
        clientAnswersText,
        brief
      );
      setScopeResult(result);
      showToast("Change request checked against verified brief.");
    } catch (err) {
      setApiError(err.message || "Failed to check change request.");
    } finally {
      setLoadingMode(null);
    }
  };

  const handleCleanEmail = () => {
    const cleaned = cleanEmailOrChat(requestText);
    if (!cleaned.wasCleaned) return;
    setCleanedBackup({ original: requestText, removedLines: cleaned.removedLines });
    setShowRemovedLines(false);
    setRequestText(cleaned.cleanedText);
    showToast(`Cleaned ${cleaned.removedLines.length} email/chat header or signature lines.`);
  };

  const handleUndoClean = () => {
    if (!cleanedBackup) return;
    setRequestText(cleanedBackup.original);
    setCleanedBackup(null);
    setShowRemovedLines(false);
    showToast("Restored original pasted text.");
  };

  const handleClearAll = () => {
    setRequestText("");
    setClientAnswersText("");
    setSelectedSampleId("");
    setAnalysis(null);
    setRound(1);
    setCleanedBackup(null);
    setShowRemovedLines(false);
    setScopeResult(null);
    setIsEditingRequest(true);
    setRequestError("");
    setRecheckError("");
    setApiError("");
    showToast("Draft cleared.");
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage error.
    }
  };

  const handleTabSelect = (tabId, idx) => {
    setActiveTab(tabId);
    tabRefs.current[idx]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const handleTabKeyDown = (e, index) => {
    let nextIndex = null;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % visibleTabs.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + visibleTabs.length) % visibleTabs.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = visibleTabs.length - 1;

    if (nextIndex !== null) {
      e.preventDefault();
      handleTabSelect(visibleTabs[nextIndex].id, nextIndex);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className="app-shell">
      <a href="#main-workspace" className="skip-link">
        Skip to workspace
      </a>

      <header className="topbar">
        <div className="brand-group">
          <span className="brand-mark" aria-hidden="true">
            BR
          </span>
          <div>
            <h1 className="brand-title">BriefReady</h1>
            <p className="brand-tagline">
              Turn messy client messages into verified, editable project briefs — zero assumptions.
            </p>
          </div>
        </div>
        <div className="topbar-actions">
          <div className="sample-select-wrap">
            <label htmlFor={`${baseId}-sample-select`} className="sr-label">
              Try a sample request
            </label>
            <select
              id={`${baseId}-sample-select`}
              className="sample-select"
              value={selectedSampleId}
              onChange={handleSampleChange}
            >
              <option value="">Try a sample...</option>
              {SAMPLE_REQUESTS.map((sample) => (
                <option key={sample.id} value={sample.id}>
                  {sample.label}
                </option>
              ))}
            </select>
          </div>
          {(requestText || analysis) && (
            <button type="button" className="btn btn-ghost" onClick={handleClearAll}>
              Clear draft
            </button>
          )}
          <ThemeToggle />
          {user ? (
            <UserMenu onOpenWorkspace={onOpenWorkspace} />
          ) : (
            <div className="auth-topbar-controls">
              <GoogleSignInButton />
              {demoLoginEnabled && (
                <>
                  <button
                    type="button"
                    className="btn btn-small btn-violet"
                    onClick={() => signInDemo("admin")}
                  >
                    Demo as Admin
                  </button>
                  <button
                    type="button"
                    className="btn btn-small btn-teal"
                    onClick={() => signInDemo("member")}
                  >
                    Demo as Member
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-small btn-secondary"
                onClick={onOpenWorkspace}
              >
                Workspaces
              </button>
            </div>
          )}
        </div>
      </header>

      {toastMessage && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}

      {serverState === "waking" && (
        <div className="alert-banner alert-waking" role="status" aria-live="polite">
          Waking up the server, this can take up to a minute...
        </div>
      )}

      {serverState === "offline" && (
        <div className="alert-banner alert-warning alert-with-action" role="status">
          <span>
            Backend server is currently unreachable. You can still use the offline Live Vagueness Meter or retry connecting.
          </span>
          <button type="button" className="btn btn-small btn-secondary" onClick={pingServer}>
            Retry server
          </button>
        </div>
      )}

      {analysis?.demo_mode && (
        <div className="alert-banner alert-demo" role="status">
          <strong>Demo mode: sample analysis, not live AI.</strong> All quotes and brief fields below are still verified by deterministic code.
        </div>
      )}

      {apiError && (
        <div className="alert-banner alert-error alert-with-action" role="alert">
          <div>
            <strong>Error:</strong> {apiError}
          </div>
          {lastAction && (
            <button
              type="button"
              className="btn btn-small btn-secondary"
              onClick={() => (lastAction === "recheck" ? runRecheck() : runAnalyze())}
              disabled={loadingMode !== null}
            >
              Try again
            </button>
          )}
        </div>
      )}

      <main id="main-workspace" tabIndex={-1} className="workspace-grid">
        {/* LEFT PANEL: Client request, highlighted quotes, and client reply re-check */}
        <section className="panel left-panel" aria-labelledby="left-panel-heading">
          <div className="panel-header-row">
            <h2 id="left-panel-heading" className="panel-heading">
              1. Client Project Request
            </h2>
            {analysis && !isEditingRequest && (
              <button
                type="button"
                className="btn btn-small btn-secondary"
                onClick={() => setIsEditingRequest(true)}
              >
                Edit request
              </button>
            )}
          </div>

          {!analysis || isEditingRequest ? (
            <form onSubmit={handleAnalyzeSubmit} noValidate>
              <div className="field-block">
                <label htmlFor={`${baseId}-request`} className="field-label">
                  Paste ONE client request
                </label>
                <span id={`${baseId}-request-hint`} className="field-hint">
                  5–6,000 characters ({requestText.length}/6000). Shortcut: Ctrl+Enter to analyse.
                </span>
                <textarea
                  ref={requestTextareaRef}
                  id={`${baseId}-request`}
                  name="request_text"
                  className="request-textarea"
                  rows={7}
                  maxLength={6000}
                  value={requestText}
                  aria-invalid={requestError ? "true" : undefined}
                  aria-describedby={`${baseId}-request-hint${requestError ? ` ${baseId}-request-err` : ""}`}
                  placeholder='Example: "Build a modern website quickly."'
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !loadingMode) {
                      e.preventDefault();
                      runAnalyze();
                    }
                  }}
                  onChange={(e) => {
                    setRequestText(e.target.value);
                    if (cleanedBackup) setCleanedBackup(null);
                    if (requestError) setRequestError("");
                  }}
                />
                {requestError && (
                  <p id={`${baseId}-request-err`} className="field-error" role="alert">
                    {requestError}
                  </p>
                )}
              </div>

              {showEmailCleaner && (emailCleanPreview.wasCleaned || cleanedBackup) && (
                <div className="cleaner-banner" role="status">
                  {cleanedBackup ? (
                    <>
                      <div className="cleaner-row">
                        <span>
                          Cleaned <strong>{cleanedBackup.removedLines.length}</strong> signature/reply line(s).
                        </span>
                        <div className="cleaner-actions">
                          <button
                            type="button"
                            className="btn-link"
                            onClick={() => setShowRemovedLines((v) => !v)}
                          >
                            {showRemovedLines ? "Hide removed" : "Show removed"}
                          </button>
                          <button type="button" className="btn btn-small btn-secondary" onClick={handleUndoClean}>
                            Undo clean
                          </button>
                        </div>
                      </div>
                      {showRemovedLines && (
                        <pre className="cleaner-removed-preview">
                          {cleanedBackup.removedLines.join("\n")}
                        </pre>
                      )}
                    </>
                  ) : (
                    <div className="cleaner-row">
                      <span>
                        Detected {emailCleanPreview.removedLines.length} email signature / quoted-reply line(s).
                      </span>
                      <button type="button" className="btn btn-small btn-secondary" onClick={handleCleanEmail}>
                        Clean email/chat
                      </button>
                    </div>
                  )}
                </div>
              )}

              {showVaguenessMeter && (
                <div className="vagueness-meter" aria-label="Live vagueness meter">
                  <div className="vagueness-meter-head">
                    <span className="vagueness-title">Live Vagueness Meter (offline)</span>
                    <span
                      className={`vagueness-count ${liveVagueMatches.length > 0 ? "vagueness-warn" : "vagueness-clean"
                        }`}
                    >
                      vague words found: {liveVagueMatches.length}
                    </span>
                  </div>
                  {liveVagueMatches.length > 0 && (
                    <p className="vagueness-preview">
                      {liveVagueSegments.map((seg, i) =>
                        seg.vague ? (
                          <mark key={i} className="hl-unclear" title={seg.title}>
                            {seg.text}
                          </mark>
                        ) : (
                          <span key={i}>{seg.text}</span>
                        )
                      )}
                    </p>
                  )}
                </div>
              )}

              <div className="action-row">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={loadingMode !== null}
                >
                  {loadingMode === "analyze" ? "Analysing..." : "Analyse request"}
                </button>
                {analysis && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setIsEditingRequest(false)}
                  >
                    Cancel edit
                  </button>
                )}
              </div>
            </form>
          ) : (
            <HighlightedRequest
              requestText={requestText}
              points={points}
              vagueTerms={vagueTerms}
            />
          )}

          {loadingMode && (
            <div className="loading-stages" aria-live="polite">
              <div className="loading-stage-header">
                <progress aria-label="Processing request" />
                <span>{LOADING_STAGES[loadingStageIndex]}</span>
              </div>
              <ol className="stage-steps">
                {LOADING_STAGES.map((stage, idx) => (
                  <li
                    key={stage}
                    className={
                      idx < loadingStageIndex
                        ? "stage-done"
                        : idx === loadingStageIndex
                          ? "stage-active"
                          : "stage-pending"
                    }
                  >
                    {stage.replace("...", "")}
                  </li>
                ))}
              </ol>
            </div>
          )}

          <p className="privacy-note">
            Your text is sent to an AI service to analyse it. We do not store it.
          </p>

          {analysis && (
            <section className="recheck-section" aria-labelledby="recheck-heading">
              <h2 id="recheck-heading" className="panel-heading">
                2. Paste Client Reply & Re-check
              </h2>
              <form onSubmit={handleRecheckSubmit} noValidate>
                <div className="field-block">
                  <label htmlFor={`${baseId}-answers`} className="field-label">
                    Client’s answers to your questions
                  </label>
                  <span id={`${baseId}-answers-hint`} className="field-hint">
                    Points turn Confirmed only when an exact quote appears in the reply (Ctrl+Enter to re-check).
                  </span>
                  <textarea
                    ref={recheckTextareaRef}
                    id={`${baseId}-answers`}
                    name="client_answers_text"
                    className="request-textarea"
                    rows={4}
                    maxLength={6000}
                    value={clientAnswersText}
                    aria-invalid={recheckError ? "true" : undefined}
                    aria-describedby={`${baseId}-answers-hint${recheckError ? ` ${baseId}-answers-err` : ""}`}
                    placeholder='e.g. "Budget is $3,000, launch by June 15, and we will send copy next Monday."'
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !loadingMode) {
                        e.preventDefault();
                        runRecheck();
                      }
                    }}
                    onChange={(e) => {
                      setClientAnswersText(e.target.value);
                      if (recheckError) setRecheckError("");
                    }}
                  />
                  {recheckError && (
                    <p id={`${baseId}-answers-err`} className="field-error" role="alert">
                      {recheckError}
                    </p>
                  )}
                </div>
                <button
                  type="submit"
                  className="btn btn-teal"
                  disabled={loadingMode !== null}
                >
                  {loadingMode === "recheck" ? "Re-checking..." : "Re-check"}
                </button>
              </form>
            </section>
          )}
        </section>

        {/* RIGHT PANEL: How to read this + Tabs (Review | Questions | Brief & Checklist) */}
        <section className="panel right-panel" aria-label="Analysis results and project brief">
          <div className="how-to-read" aria-label="How to read this">
            <span className="how-to-title">How to read this:</span>
            <span className="label-chip chip-confirmed">✓ Confirmed · exact quote verified</span>
            <span className="label-chip chip-unclear">? Unclear · vague wording</span>
            <span className="label-chip chip-missing">! Missing · “To be confirmed”</span>
            {user && analysis && (
              <button
                type="button"
                className="btn btn-small btn-violet"
                onClick={() => setSaveModalOpen(true)}
                style={{ marginLeft: "auto" }}
              >
                Save to workspace
              </button>
            )}
          </div>

          <div className="tablist" role="tablist" aria-label="Brief views">
            {visibleTabs.map((tab, idx) => {
              const selected = activeTab === tab.id;
              const badge =
                tab.id === "review" && analysis
                  ? points.length
                  : tab.id === "questions" && analysis
                    ? openQuestionsCount
                    : tab.id === "scope" && scopeResult
                      ? scopeResult.items?.length || null
                      : null;

              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${baseId}-tab-${tab.id}`}
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  className="tab-btn"
                  onClick={() => handleTabSelect(tab.id, idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  <span>{tab.label}</span>
                  {badge !== null && <span className="tab-count">{badge}</span>}
                </button>
              );
            })}
          </div>

          {!analysis ? (
            <div className="empty-hero">
              <h2>Paste a client request on the left to begin</h2>
              <p>
                BriefReady separates verified facts from vague wording like{" "}
                <em>“modern”</em> or <em>“quickly”</em>, flags missing decisions,
                and builds an editable brief with zero invented details.
              </p>
            </div>
          ) : (
            <>
              <div
                role="tabpanel"
                id={`${baseId}-panel-review`}
                aria-labelledby={`${baseId}-tab-review`}
                hidden={activeTab !== "review"}
              >
                <ReviewTab
                  points={points}
                  vagueTerms={vagueTerms}
                  warnings={warnings}
                  verificationReport={verificationReport}
                  readiness={readiness}
                  changeLog={changeLog}
                  round={round}
                  resolvedCount={resolvedCount}
                  openCount={openCount}
                  features={features}
                />
              </div>

              <div
                role="tabpanel"
                id={`${baseId}-panel-questions`}
                aria-labelledby={`${baseId}-tab-questions`}
                hidden={activeTab !== "questions"}
              >
                <QuestionsTab
                  key={analysisSeq}
                  questions={questions}
                  points={points}
                  features={features}
                  onConfirmAnswer={handleConfirmAnswer}
                  onCopySuccess={showToast}
                />
              </div>

              <div
                role="tabpanel"
                id={`${baseId}-panel-brief`}
                aria-labelledby={`${baseId}-tab-brief`}
                hidden={activeTab !== "brief"}
              >
                <BriefChecklistTab
                  brief={brief}
                  checklist={checklist}
                  onEditBriefField={handleEditBriefField}
                  onToggleChecklist={handleToggleChecklist}
                  onAddChecklistItem={handleAddChecklistItem}
                  onCopySuccess={showToast}
                />
              </div>

              {showScopeGuard && (
                <div
                  role="tabpanel"
                  id={`${baseId}-panel-scope`}
                  aria-labelledby={`${baseId}-tab-scope`}
                  hidden={activeTab !== "scope"}
                >
                  <ScopeGuardTab
                    scopeResult={scopeResult}
                    loading={loadingMode === "scope"}
                    onRunScopeCheck={handleRunScopeCheck}
                    onCopySuccess={showToast}
                  />
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <BriefSaveModal
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        requestText={requestText}
        clientAnswersText={clientAnswersText}
        analysis={analysis}
        onSaved={(created) => {
          setSaveModalOpen(false);
          showToast(`Saved brief to '${created.name}'.`);
          onOpenWorkspace({ workspaceId: created.workspace_id, projectId: created.id });
        }}
      />

      <footer className="app-footer">
        <span>BriefReady — AI proposes, deterministic code verifies.</span>
      </footer>
    </div>
  );
}
