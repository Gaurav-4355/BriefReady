import { useMemo, useState } from "react";
import { decodeQuestionsFragment } from "../utils/fragmentShare.js";

export default function ClientAnswerPage() {
  const { questions, error } = useMemo(
    () => decodeQuestionsFragment(typeof window !== "undefined" ? window.location.hash : ""),
    []
  );

  const [answers, setAnswers] = useState({});
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState("");

  const handleSelectChoice = (id, choice) => {
    setAnswers((prev) => ({ ...prev, [id]: choice }));
  };

  const handleCopyAnswers = async () => {
    const lines = questions.map((q, idx) => {
      const ans = (answers[q.id] || "").trim() || "Still to be confirmed";
      return `${idx + 1}. ${q.text}\nAnswer: ${ans}`;
    });
    const text = lines.join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setToast("Your answers were copied! Paste them back to your freelancer.");
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setToast("Could not access clipboard. Please select and copy your answers manually.");
    }
  };

  return (
    <div className="app-shell client-shell">
      <header className="topbar">
        <div className="brand-group">
          <span className="brand-mark" aria-hidden="true">
            BR
          </span>
          <div>
            <h1 className="brand-title">BriefReady · Client Quick Reply</h1>
            <p className="brand-tagline">
              Tap an option or type a short answer. Nothing on this page is stored or sent to any server.
            </p>
          </div>
        </div>
      </header>

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      <main className="panel">
        {error ? (
          <div className="alert-banner alert-error" role="alert">
            <strong>Cannot open questions:</strong> {error}
          </div>
        ) : (
          <div className="tab-inner">
            <p className="privacy-note">
              Privacy note: Questions are stored only in this page’s URL fragment (<code>#...</code>) and never leave your browser.
            </p>

            <ol className="question-list">
              {questions.map((q) => {
                const value = answers[q.id] || "";
                return (
                  <li key={q.id} className="question-card">
                    <p className="question-text">{q.text}</p>
                    {q.choices.length > 0 && (
                      <div className="choices-row" role="group" aria-label={`Choices for ${q.text}`}>
                        {q.choices.map((choice) => {
                          const active = value === choice;
                          return (
                            <button
                              key={choice}
                              type="button"
                              className={`choice-chip ${active ? "choice-chip-active" : ""}`}
                              aria-pressed={active}
                              onClick={() => handleSelectChoice(q.id, choice)}
                            >
                              {choice}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <label htmlFor={`client-ans-${q.id}`} className="sr-label">
                      Your answer for {q.text}
                    </label>
                    <input
                      id={`client-ans-${q.id}`}
                      type="text"
                      className="text-input"
                      placeholder="Type your answer..."
                      value={value}
                      onChange={(e) => handleSelectChoice(q.id, e.target.value)}
                    />
                  </li>
                );
              })}
            </ol>

            <div className="action-row">
              <button type="button" className="btn btn-primary" onClick={handleCopyAnswers}>
                {copied ? "Copied!" : "Copy my answers"}
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
