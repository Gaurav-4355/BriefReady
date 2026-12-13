import { useState } from "react";

const UNCONFIRMED_VALUE = "To be confirmed";

export default function BriefChecklistTab({
  brief,
  checklist,
  onEditBriefField,
  onToggleChecklist,
  onAddChecklistItem,
  onCopySuccess,
}) {
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [copiedChecklist, setCopiedChecklist] = useState(false);
  const [newTaskText, setNewTaskText] = useState("");

  const doneCount = checklist.filter((item) => item.done).length;
  const totalCount = checklist.length;

  const handleCopyBrief = async () => {
    const text = brief.map((item) => `${item.field}: ${item.value}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBrief(true);
      onCopySuccess("Project brief copied to clipboard.");
      setTimeout(() => setCopiedBrief(false), 2000);
    } catch {
      onCopySuccess("Could not access clipboard. Please copy manually.");
    }
  };

  const handleCopyChecklist = async () => {
    const text = checklist
      .map((item) => `- [${item.done ? "x" : " "}] ${item.text}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text || "No checklist items yet.");
      setCopiedChecklist(true);
      onCopySuccess("Deliverables checklist copied to clipboard.");
      setTimeout(() => setCopiedChecklist(false), 2000);
    } catch {
      onCopySuccess("Could not access clipboard. Please copy manually.");
    }
  };

  const handleAddItemSubmit = (e) => {
    e.preventDefault();
    const trimmed = newTaskText.trim();
    if (!trimmed) return;
    onAddChecklistItem(trimmed);
    setNewTaskText("");
  };

  return (
    <div className="tab-inner">
      <section aria-labelledby="brief-heading">
        <div className="tab-toolbar">
          <div>
            <h2 id="brief-heading" className="panel-heading">
              Editable Project Brief
            </h2>
            <p className="panel-hint">
              Built strictly from verified facts. Amber fields still need confirmation.
            </p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={handleCopyBrief}>
            {copiedBrief ? "Copied!" : "Copy brief"}
          </button>
        </div>

        <div className="brief-grid">
          {brief.map((item, idx) => {
            const isUnconfirmed = item.value.trim() === UNCONFIRMED_VALUE;
            const inputId = `brief-field-${idx}`;
            return (
              <div
                key={item.field}
                className={`brief-field-card ${isUnconfirmed ? "brief-unconfirmed" : "brief-confirmed"}`}
              >
                <div className="brief-field-top">
                  <label htmlFor={inputId} className="brief-field-label">
                    {item.field}
                  </label>
                  <span className={`status-tag ${isUnconfirmed ? "tag-amber" : "tag-green"}`}>
                    {isUnconfirmed ? "Needs confirmation" : "Verified"}
                  </span>
                </div>
                <textarea
                  id={inputId}
                  className="brief-field-input"
                  rows={item.value.length > 75 ? 3 : 2}
                  value={item.value}
                  onChange={(e) => onEditBriefField(item.field, e.target.value)}
                />
                {!isUnconfirmed && item.quote && (
                  <p className="brief-quote-source">Source: “{item.quote}”</p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="checklist-section" aria-labelledby="checklist-heading">
        <div className="tab-toolbar">
          <div>
            <h2 id="checklist-heading" className="panel-heading">
              Deliverables Checklist
            </h2>
            <p className="checklist-progress-text" role="status">
              {totalCount === 0
                ? "0 items yet — confirm deliverables or features to populate."
                : `${doneCount} of ${totalCount} done`}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleCopyChecklist}
            disabled={totalCount === 0}
          >
            {copiedChecklist ? "Copied!" : "Copy checklist"}
          </button>
        </div>

        {totalCount > 0 && (
          <progress
            className="checklist-progress-bar"
            value={doneCount}
            max={totalCount}
            aria-label={`Checklist completion: ${doneCount} of ${totalCount} done`}
          />
        )}

        {checklist.length > 0 && (
          <div className="checklist-items">
            {checklist.map((item) => (
              <div
                key={item.id}
                className={`checklist-row ${item.done ? "checklist-row-done" : ""}`}
              >
                <input
                  id={`chk-box-${item.id}`}
                  type="checkbox"
                  className="checklist-checkbox"
                  checked={item.done}
                  onChange={() => onToggleChecklist(item.id)}
                />
                <label htmlFor={`chk-box-${item.id}`} className="checklist-label">
                  {item.text}
                </label>
                <span className={`status-tag ${item.done ? "tag-green" : "tag-neutral"}`}>
                  {item.done ? "Done" : "Pending"}
                </span>
              </div>
            ))}
          </div>
        )}

        <form className="add-checklist-form" onSubmit={handleAddItemSubmit}>
          <label htmlFor="new-checklist-item" className="sr-label">
            Add checklist deliverable
          </label>
          <input
            id="new-checklist-item"
            type="text"
            className="text-input"
            placeholder="Add a deliverable or task..."
            value={newTaskText}
            onChange={(e) => setNewTaskText(e.target.value)}
          />
          <button type="submit" className="btn btn-violet">
            Add item
          </button>
        </form>
      </section>
    </div>
  );
}
