export default function VerificationReport({ report }) {
  if (!report) return null;

  const {
    quotes_checked = 0,
    quotes_verified = 0,
    downgraded_to_missing = 0,
    facts_rejected = 0,
    downgraded_items = [],
  } = report;

  return (
    <section className="verify-report-card" aria-label="Verification report">
      <div className="verify-report-head">
        <span className="verify-report-title">Code Verification Report</span>
        <span className="verify-report-summary">
          <strong>{quotes_checked}</strong> quotes checked ·{" "}
          <strong>{quotes_verified}</strong> verified ·{" "}
          <strong>{downgraded_to_missing}</strong> downgraded to Missing ·{" "}
          <strong>{facts_rejected}</strong> facts rejected by consistency check
        </span>
      </div>

      {downgraded_items.length > 0 && (
        <details className="verify-report-details">
          <summary>
            View {downgraded_items.length} downgraded item
            {downgraded_items.length === 1 ? "" : "s"} and why
          </summary>
          <ul className="downgraded-list">
            {downgraded_items.map((item, idx) => (
              <li key={`${item.point_id}-${idx}`}>
                <strong>{item.point}</strong> (was {item.original_label}): {item.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
