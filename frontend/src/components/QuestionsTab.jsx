import { useMemo, useState } from "react";
import { encodeQuestionsFragment } from "../utils/fragmentShare.js";
import { composeClientMessage } from "../utils/messageComposer.js";

const PRIORITY_META = {
  1: { label: "Priority 1 · Blocks work", className: "prio-1" },
  2: { label: "Priority 2 · Important", className: "prio-2" },
  3: { label: "Priority 3 · Nice to know", className: "prio-3" },
};

export default function QuestionsTab({
  questions,
  points,
  features = {},
  onConfirmAnswer,
  onCopySuccess,
}) {
  const [draftAnswers, setDraftAnswers] = useState({});
  const [otherInputs, setOtherInputs] = useState({});
  const [copied, setCopied] = useState(false);

  // Message composer state
  const [excludedIds, setExcludedIds] = useState({});
  const [tone, setTone] = useState("friendly");
  const [language, setLanguage] = useState("English");
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [shareError, setShareError] = useState("");

  const pointsById = Object.fromEntries((points || []).map((p) => [p.id, p]));

  const showComposer =
    import.meta.env.VITE_FEATURE_MESSAGE_COMPOSER !== "false" &&
    features.FEATURE_MESSAGE_COMPOSER !== false;
  const showClientPage =
    import.meta.env.VITE_FEATURE_CLIENT_ANSWER_PAGE !== "false" &&
    features.FEATURE_CLIENT_ANSWER_PAGE !== false;

  const selectedQuestions = useMemo(
    () => (questions || []).filter((q) => !excludedIds[q.id]),
    [questions, excludedIds]
  );

  const composed = useMemo(
    () => composeClientMessage(selectedQuestions, tone, language),
    [selectedQuestions, tone, language]
  );

  const handleSelectChoice = (questionId, choice) => {
    setOtherInputs((prev) => ({ ...prev, [questionId]: "" }));
    setDraftAnswers((prev) => ({ ...prev, [questionId]: choice }));
  };

  const handleOtherChange = (questionId, value) => {
    setOtherInputs((prev) => ({ ...prev, [questionId]: value }));
    setDraftAnswers((prev) => ({ ...prev, [questionId]: value }));
  };

  const handleConfirm = (question) => {
    const answer = (draftAnswers[question.id] ?? "").trim();
    if (!answer) return;
    onConfirmAnswer(question.point_id, answer);
  };

  const handleToggleInclude = (questionId) => {
    setExcludedIds((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
    setShareError("");
  };

  const handleCopyAll = async () => {
    if (questions.length === 0) return;
    const formatted = questions
      .map((q, idx) => `${idx + 1}. [P${q.priority}] ${q.text}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      onCopySuccess("All questions copied to clipboard.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onCopySuccess("Could not access clipboard. Please copy manually.");
    }
  };

  const handleCopyComposed = async () => {
    if (!composed.message) return;
    try {
      await navigator.clipboard.writeText(composed.message);
      setCopiedMsg(true);
      onCopySuccess("Client message copied to clipboard.");
      setTimeout(() => setCopiedMsg(false), 2000);
    } catch {
      onCopySuccess("Could not access clipboard. Please copy manually.");
    }
  };

  const handleCopyClientLink = async () => {
    const { fragment, error } = encodeQuestionsFragment(selectedQuestions);
    if (error) {
      setShareError(error);
      return;
    }
    setShareError("");
    const origin =
      typeof window !== "undefined" ? window.location.origin : "http://localhost:5173";
    const shareUrl = `${origin}/client#${fragment}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      onCopySuccess("Private /client answer link copied (stored in URL #fragment only).");
    } catch {
      setShareError(`Copy this link manually: ${shareUrl}`);
    }
  };

  return (
    <div className="tab-inner">
      <div className="tab-toolbar">
        <div>
          <h2 className="panel-heading">Clarification questions</h2>
          <p className="panel-hint">
            Pick a suggested answer or type your own, then click <strong>Confirm</strong> to lock it into the brief.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handleCopyAll}
          disabled={questions.length === 0}
        >
          {copied ? "Copied!" : "Copy all questions"}
        </button>
      </div>

      {questions.length === 0 ? (
        <div className="empty-card">
          <p>
            No open clarification questions remain — every analysed point is confirmed or you can edit the brief directly.
          </p>
        </div>
      ) : (
        <>
          <ol className="question-list">
            {questions.map((question) => {
              const linkedPoint = pointsById[question.point_id];
              const prio = PRIORITY_META[question.priority] || PRIORITY_META[2];
              const selected = draftAnswers[question.id] ?? "";
              const otherValue = otherInputs[question.id] ?? "";
              const isConfirmedByUser = linkedPoint?.label === "Confirmed";
              const included = !excludedIds[question.id];

              return (
                <li
                  key={question.id}
                  className={`question-card ${isConfirmedByUser ? "question-card-confirmed" : ""}`}
                >
                  <div className="question-top">
                    <span className={`prio-badge ${prio.className}`}>{prio.label}</span>
                    {linkedPoint && (
                      <span className="linked-point">
                        Category: <strong>{linkedPoint.category.replace("_", " ")}</strong>
                      </span>
                    )}
                    {showComposer && (
                      <label className="include-check">
                        <input
                          type="checkbox"
                          checked={included}
                          onChange={() => handleToggleInclude(question.id)}
                        />
                        <span>Include in message</span>
                      </label>
                    )}
                  </div>

                  <p className="question-text">{question.text}</p>

                  {question.choices && question.choices.length > 0 && (
                    <div
                      className="choices-row"
                      role="group"
                      aria-label={`Suggested answers for ${question.text}`}
                    >
                      {question.choices.map((choice) => {
                        const active = selected === choice && !otherValue;
                        return (
                          <button
                            key={choice}
                            type="button"
                            className={`choice-chip ${active ? "choice-chip-active" : ""}`}
                            aria-pressed={active}
                            onClick={() => handleSelectChoice(question.id, choice)}
                          >
                            {choice}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="question-confirm-row">
                    <div className="other-input-wrap">
                      <label htmlFor={`other-${question.id}`} className="sr-label">
                        Other answer
                      </label>
                      <input
                        id={`other-${question.id}`}
                        type="text"
                        className="text-input"
                        placeholder="Or type custom answer..."
                        value={otherValue}
                        onChange={(e) => handleOtherChange(question.id, e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-teal"
                      disabled={!selected.trim()}
                      onClick={() => handleConfirm(question)}
                    >
                      {isConfirmedByUser ? "Update" : "Confirm"}
                    </button>
                  </div>

                  {isConfirmedByUser && (
                    <p className="confirmed-inline" role="status">
                      ✓ Confirmed in brief: <strong>{linkedPoint.point}</strong>
                    </p>
                  )}
                </li>
              );
            })}
          </ol>

          {showComposer && (
            <section className="composer-card" aria-labelledby="composer-heading">
              <div className="tab-toolbar">
                <div>
                  <h3 id="composer-heading" className="panel-heading">
                    Client Message Composer
                  </h3>
                  <p className="panel-hint">
                    Built strictly from your selected verified questions ({selectedQuestions.length} selected).
                  </p>
                </div>
                <div className="composer-controls">
                  <label className="composer-select-label">
                    Tone
                    <select
                      aria-label="Message tone"
                      className="composer-select"
                      value={tone}
                      onChange={(e) => setTone(e.target.value)}
                    >
                      <option value="friendly">Friendly</option>
                      <option value="formal">Formal</option>
                      <option value="short">Short</option>
                    </select>
                  </label>
                  <label className="composer-select-label">
                    Language
                    <select
                      aria-label="Message language"
                      className="composer-select"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                    >
                      <option value="English">English</option>
                      <option value="Hinglish">Hinglish</option>
                      <option value="Hindi">Hindi</option>
                    </select>
                  </label>
                </div>
              </div>

              {selectedQuestions.length === 0 ? (
                <p className="empty-state">Select at least one question above to compose a client message.</p>
              ) : (
                <>
                  <pre className="reply-draft-box">{composed.message}</pre>

                  {shareError && (
                    <p className="field-error" role="alert">
                      {shareError}
                    </p>
                  )}

                  <div className="composer-actions">
                    <button type="button" className="btn btn-primary" onClick={handleCopyComposed}>
                      {copiedMsg ? "Copied!" : "Copy message"}
                    </button>
                    <a
                      className="btn btn-secondary share-link"
                      href={`mailto:?subject=${encodeURIComponent("Quick questions about your project brief")}&body=${encodeURIComponent(composed.message)}`}
                    >
                      Email via mailto
                    </a>
                    <a
                      className="btn btn-teal share-link"
                      href={`https://wa.me/?text=${encodeURIComponent(composed.message)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Share on WhatsApp
                    </a>
                    {showClientPage && (
                      <button
                        type="button"
                        className="btn btn-violet"
                        onClick={handleCopyClientLink}
                      >
                        Copy /client answer link
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
