import { useState } from "react";

export default function ReadinessCard({ readiness }) {
  const [showFormula, setShowFormula] = useState(false);

  if (!readiness) return null;

  const isReady = readiness.score >= 75;

  return (
    <section
      className={`readiness-card ${isReady ? "readiness-good" : "readiness-warn"}`}
      aria-label="Brief readiness score"
    >
      <div className="readiness-main">
        <div className="readiness-score-badge" aria-hidden="true">
          <span className="readiness-number">{readiness.score}</span>
          <span className="readiness-max">/100</span>
        </div>

        <div className="readiness-info">
          <div className="readiness-title-row">
            <strong>{readiness.status}</strong>
            <button
              type="button"
              className="btn-link"
              aria-expanded={showFormula}
              onClick={() => setShowFormula((v) => !v)}
              title={readiness.formula}
            >
              {showFormula ? "Hide formula" : "How it's scored"}
            </button>
          </div>
          <progress
            className="readiness-progress"
            value={readiness.score}
            max={100}
            aria-label={`Brief readiness score ${readiness.score} out of 100`}
          />
        </div>
      </div>

      {showFormula && (
        <div className="readiness-formula-box">
          <p className="readiness-formula-text">{readiness.formula}</p>
          {Array.isArray(readiness.breakdown) && readiness.breakdown.length > 0 && (
            <ul className="readiness-breakdown">
              {readiness.breakdown.map((row) => (
                <li key={row.label}>
                  <span>{row.label}</span>
                  <span>
                    {row.points >= 0 ? `+${row.points}` : row.points}
                    {row.max_points ? ` / ${row.max_points}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
