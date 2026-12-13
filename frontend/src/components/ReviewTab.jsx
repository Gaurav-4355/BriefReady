import { useState } from "react";
import ReadinessCard from "./ReadinessCard.jsx";
import VerificationReport from "./VerificationReport.jsx";

const LABEL_META = {
  Confirmed: { className: "chip-confirmed", icon: "✓", text: "Confirmed" },
  Unclear: { className: "chip-unclear", icon: "?", text: "Unclear" },
  Missing: { className: "chip-missing", icon: "!", text: "Missing" },
};

const SOURCE_LABELS = {
  request: "From request",
  client_answer: "From client reply",
  user_confirmed: "Confirmed by you",
};

export default function ReviewTab({
  points,
  vagueTerms,
  warnings,
  verificationReport,
  readiness,
  changeLog = [],
  round = 1,
  resolvedCount = 0,
  openCount = 0,
  features = {},
}) {
  const [openWhyId, setOpenWhyId] = useState(null);

  const counts = {
    Confirmed: points.filter((p) => p.label === "Confirmed").length,
    Unclear: points.filter((p) => p.label === "Unclear").length,
    Missing: points.filter((p) => p.label === "Missing").length,
  };

  const showReport = features.FEATURE_VERIFICATION_REPORT !== false;
  const showReviewBadge = features.FEATURE_NEEDS_REVIEW_BADGE !== false;
  const showWhyLabel = features.FEATURE_WHY_LABEL !== false;
  const showReadiness = features.FEATURE_READINESS_SCORE !== false;
  const showChangeLog = features.FEATURE_CHANGE_LOG !== false;

  return (
    <div className="tab-inner">
      {showReadiness && readiness && <ReadinessCard readiness={readiness} />}

      {showChangeLog && round > 1 && (
        <section className="changelog-card" aria-label="Clarification round change log">
          <div className="changelog-head">
            <span className="changelog-title">Clarification Round {round}</span>
            <span className="changelog-counts">
              {resolvedCount || counts.Confirmed} resolved · {openCount || counts.Unclear + counts.Missing} still open
            </span>
          </div>
          {changeLog.length === 0 ? (
            <p className="changelog-empty">No label transitions recorded in this round.</p>
          ) : (
            <ul className="changelog-list">
              {changeLog.map((entry, idx) => (
                <li key={`${entry.category}-${idx}`}>{entry.summary}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {showReport && verificationReport && (
        <VerificationReport report={verificationReport} />
      )}

      {warnings.length > 0 && (
        <div className="alert-banner alert-warning" role="alert">
          <strong>Heads up:</strong>
          <ul>
            {warnings.map((warning, idx) => (
              <li key={idx}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="stats-row" aria-label="Verification summary counts">
        <span className="stat-pill stat-confirmed">✓ {counts.Confirmed} Confirmed</span>
        <span className="stat-pill stat-unclear">? {counts.Unclear} Unclear</span>
        <span className="stat-pill stat-missing">! {counts.Missing} Missing</span>
        <span className="stat-pill stat-vague">{vagueTerms.length} Vague terms</span>
      </div>

      {points.length === 0 ? (
        <p className="empty-state">
          No verified requirement points yet. Check the vague terms below or the Brief tab.
        </p>
      ) : (
        <ul className="card-list" aria-label="Extracted brief points">
          {points.map((point) => {
            const meta = LABEL_META[point.label] || LABEL_META.Missing;
            const isWhyOpen = openWhyId === point.id;
            const whyText =
              point.why_label ||
              (point.quote
                ? `Quote verified in ${SOURCE_LABELS[point.source] || "source"}.`
                : "No quote found in source text; marked Missing.");

            return (
              <li key={point.id} className={`point-card border-${point.label.toLowerCase()}`}>
                <div className="point-header">
                  <span className={`label-chip ${meta.className}`}>
                    <span aria-hidden="true">{meta.icon}</span> {meta.text}
                  </span>
                  <span className="meta-pill">{point.category.replace("_", " ")}</span>
                  <span className="meta-source">
                    {SOURCE_LABELS[point.source] || "From request"}
                  </span>
                  {point.unverified && (
                    <span className="meta-unverified">Quote unverified</span>
                  )}
                  {showReviewBadge && point.needs_human_review && (
                    <span className="meta-review-badge">Needs human review</span>
                  )}
                </div>

                <h3 className="point-title">{point.point}</h3>

                {point.quote ? (
                  <blockquote className="point-quote">“{point.quote}”</blockquote>
                ) : (
                  <p className="no-quote">No quote in source text — needs client confirmation.</p>
                )}

                {point.note && <p className="point-note">{point.note}</p>}

                {showWhyLabel && (
                  <div className="why-label-wrap">
                    <button
                      type="button"
                      className="btn-link why-label-btn"
                      aria-expanded={isWhyOpen}
                      onClick={() => setOpenWhyId(isWhyOpen ? null : point.id)}
                    >
                      {isWhyOpen ? "Hide reason" : "Why this label?"}
                    </button>
                    {isWhyOpen && (
                      <div className="why-popover" role="note">
                        <p>{whyText}</p>
                        {point.review_reasons?.length > 0 && (
                          <ul>
                            {point.review_reasons.map((r, i) => (
                              <li key={i}>{r}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {vagueTerms.length > 0 && (
        <section className="vague-section" aria-labelledby="vague-terms-heading">
          <h3 id="vague-terms-heading" className="section-subtitle">
            Vague phrasing flagged
          </h3>
          <ul className="vague-list">
            {vagueTerms.map((item, idx) => (
              <li key={`${item.term}-${idx}`} className="vague-card">
                <div className="vague-top">
                  <span className="label-chip chip-unclear">“{item.quote}”</span>
                  <span className="vague-term-name">Term: {item.term}</span>
                </div>
                <p className="vague-why">{item.why}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
