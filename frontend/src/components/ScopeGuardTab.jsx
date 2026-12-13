import { useId, useState } from "react";

const CLASS_META = {
  "Already in scope": { className: "chip-confirmed", border: "border-confirmed", icon: "✓" },
  "New / not in the confirmed brief": { className: "chip-violet", border: "border-violet", icon: "+" },
  "Conflicts with a confirmed item": { className: "chip-missing", border: "border-missing", icon: "!" },
  "Needs discussion": { className: "chip-unclear", border: "border-unclear", icon: "?" },
};

export default function ScopeGuardTab({
  scopeResult,
  loading,
  onRunScopeCheck,
  onCopySuccess,
}) {
  const [changeText, setChangeText] = useState("");
  const [error, setError] = useState("");
  const [copiedDraft, setCopiedDraft] = useState(false);
  const inputId = useId();

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = changeText.trim();
    if (trimmed.length < 5) {
      setError("Paste at least 5 characters of the client's later message.");
      return;
    }
    setError("");
    await onRunScopeCheck(changeText);
  };

  const handleCopyDraft = async () => {
    if (!scopeResult?.reply_draft) return;
    try {
      await navigator.clipboard.writeText(scopeResult.reply_draft);
      setCopiedDraft(true);
      onCopySuccess("Polite reply draft copied to clipboard.");
      setTimeout(() => setCopiedDraft(false), 2000);
    } catch {
      onCopySuccess("Could not access clipboard. Please copy manually.");
    }
  };

  return (
    <div className="tab-inner">
      <div>
        <h2 className="panel-heading">Change request check</h2>
        <p className="panel-hint">
          Paste a later client message to compare each item against your verified brief — catching scope creep and conflicts before you say yes.
        </p>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        <div className="field-block">
          <label htmlFor={inputId} className="field-label">
            Later client message
          </label>
          <span id={`${inputId}-hint`} className="field-hint">
            Every cited quote from the brief and the new message is verified by code (Ctrl+Enter to check).
          </span>
          <textarea
            id={inputId}
            className="request-textarea"
            rows={4}
            maxLength={6000}
            value={changeText}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={`${inputId}-hint${error ? ` ${inputId}-err` : ""}`}
            placeholder='e.g. "Can we also add a blog, Stripe billing, and launch May 5 instead of May 20?"'
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !loading) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            onChange={(e) => {
              setChangeText(e.target.value);
              if (error) setError("");
            }}
          />
          {error && (
            <p id={`${inputId}-err`} className="field-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <button type="submit" className="btn btn-violet" disabled={loading}>
          {loading ? "Checking scope..." : "Check against brief"}
        </button>
      </form>

      {scopeResult && (
        <div className="scope-results">
          {scopeResult.warnings?.length > 0 && (
            <div className="alert-banner alert-warning" role="alert">
              <strong>Verification warnings:</strong>
              <ul>
                {scopeResult.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <ul className="card-list" aria-label="Classified change request items">
            {scopeResult.items.map((item) => {
              const meta = CLASS_META[item.classification] || CLASS_META["Needs discussion"];
              return (
                <li key={item.id} className={`point-card ${meta.border}`}>
                  <div className="point-header">
                    <span className={`label-chip ${meta.className}`}>
                      <span aria-hidden="true">{meta.icon}</span> {item.classification}
                    </span>
                    {item.brief_field && (
                      <span className="meta-pill">{item.brief_field}</span>
                    )}
                  </div>

                  <h3 className="point-title">{item.item}</h3>

                  {item.new_quote && (
                    <blockquote className="point-quote">
                      <strong>New message quote:</strong> “{item.new_quote}”
                    </blockquote>
                  )}
                  {item.brief_quote && (
                    <blockquote className="point-quote scope-brief-quote">
                      <strong>Confirmed brief quote:</strong> “{item.brief_quote}”
                    </blockquote>
                  )}

                  {item.reason && <p className="point-note">{item.reason}</p>}
                </li>
              );
            })}
          </ul>

          {scopeResult.reply_draft && (
            <section className="reply-draft-card" aria-labelledby="reply-draft-heading">
              <div className="tab-toolbar">
                <div>
                  <h3 id="reply-draft-heading" className="panel-heading">
                    Polite Reply Draft
                  </h3>
                  <p className="panel-hint">
                    Lists in-scope, new, and decision items only — zero prices, timelines, or promises.
                  </p>
                </div>
                <button type="button" className="btn btn-secondary" onClick={handleCopyDraft}>
                  {copiedDraft ? "Copied!" : "Copy reply draft"}
                </button>
              </div>
              <pre className="reply-draft-box">{scopeResult.reply_draft}</pre>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
