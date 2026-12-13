import { useState } from "react";

const PRIORITY_META = {
  1: { label: "Priority 1 · Blocks work", className: "prio-1" },
  2: { label: "Priority 2 · Important", className: "prio-2" },
  3: { label: "Priority 3 · Nice to know", className: "prio-3" },
};

export default function QuestionsTab({
  questions,
  points,
  onConfirmAnswer,
  onCopySuccess,
}) {
  const [draftAnswers, setDraftAnswers] = useState({});
  const [otherInputs, setOtherInputs] = useState({});
  const [copied, setCopied] = useState(false);

  const pointsById = Object.fromEntries((points || []).map((p) => [p.id, p]));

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
        <ol className="question-list">
          {questions.map((question) => {
            const linkedPoint = pointsById[question.point_id];
            const prio = PRIORITY_META[question.priority] || PRIORITY_META[2];
            const selected = draftAnswers[question.id] ?? "";
            const otherValue = otherInputs[question.id] ?? "";
            const isConfirmedByUser = linkedPoint?.label === "Confirmed";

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
                </div>

                <p className="question-text">{question.text}</p>

                {question.choices && question.choices.length > 0 && (
                  <div className="choices-row" role="group" aria-label={`Suggested answers for ${question.text}`}>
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
      )}
    </div>
  );
}
