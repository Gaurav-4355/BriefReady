import { useEffect, useState } from "react";
import {
  approveTaskSuggestions,
  approveWaitingConversion,
  generateTaskSuggestions,
  listTaskSuggestions,
  recheckWaitingCards,
} from "../api.js";
import { Button, Chip } from "./ui/UiPrimitives.jsx";

export default function TaskSuggestionsPanel({
  project,
  members,
  isAdmin,
  onBoardChanged,
  onNotify,
}) {
  const [suggestions, setSuggestions] = useState([]);
  const [edits, setEdits] = useState({});
  const [selected, setSelected] = useState({});
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // Waiting-for-client recheck conversion state
  const [recheckAnswers, setRecheckAnswers] = useState("");
  const [convertibleCards, setConvertibleCards] = useState([]);

  const syncSuggestions = (rows) => {
    setSuggestions(rows);
    const nextEdits = {};
    const nextSel = {};
    rows.forEach((s) => {
      nextEdits[s.id] = {
        title: s.title,
        assignee_id: s.assignee_id || "", // NEVER auto-assign
        due_date: "",
        priority: s.priority || "medium",
        weight: s.weight ?? 1,
      };
      nextSel[s.id] = true;
    });
    setEdits(nextEdits);
    setSelected(nextSel);
  };

  useEffect(() => {
    if (!project?.id) return;
    setLoading(true);
    listTaskSuggestions(project.id)
      .then((res) => syncSuggestions(res.suggestions || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [project?.id]);

  if (!project?.has_brief) return null;

  const handleGenerate = async () => {
    setGenerating(true);
    setError("");
    try {
      const res = await generateTaskSuggestions(project.id, true);
      syncSuggestions(res.suggestions || []);
      onNotify?.("Generated task suggestions from verified Confirmed points.", "success");
    } catch (err) {
      setError(err.message || "Could not generate task suggestions.");
    } finally {
      setGenerating(false);
    }
  };

  const updateEdit = (id, patch) => {
    setEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || {}), ...patch },
    }));
  };

  const handleApproveSelected = async (approveFlag) => {
    if (!isAdmin) return;
    const pickedIds = Object.keys(selected).filter((id) => selected[id]);
    if (pickedIds.length === 0) return;

    setSubmitting(true);
    setError("");
    try {
      const approvals = pickedIds.map((taskId) => {
        const row = edits[taskId] || {};
        return {
          task_id: taskId,
          approve: approveFlag,
          title: row.title,
          assignee_id: row.assignee_id || null,
          due_date: row.due_date ? `${row.due_date}T12:00:00Z` : null,
          priority: row.priority,
          weight: Number(row.weight) || 1,
        };
      });
      const res = await approveTaskSuggestions(project.id, approvals);
      const remaining = suggestions.filter((s) => !pickedIds.includes(s.id));
      syncSuggestions(remaining);
      onNotify?.(
        approveFlag
          ? `Approved ${res.approved_ids.length} cards onto the board.`
          : `Rejected ${res.rejected_ids.length} suggestions.`,
        "success"
      );
      if (onBoardChanged) await onBoardChanged();
    } catch (err) {
      setError(err.message || "Could not process task approvals.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckConvertible = async (e) => {
    e.preventDefault();
    if (!recheckAnswers.trim()) return;
    setError("");
    try {
      const res = await recheckWaitingCards(project.id, recheckAnswers);
      setConvertibleCards(res.convertible_cards || []);
      if ((res.convertible_cards || []).length === 0) {
        onNotify?.("No Waiting for client cards matched new Confirmed quotes.", "info");
      }
    } catch (err) {
      setError(err.message || "Could not check waiting cards.");
    }
  };

  const handleApproveConversion = async (card) => {
    if (!isAdmin) return;
    setError("");
    try {
      await approveWaitingConversion(card.task_id, {
        verified_point_id: card.verified_point_id,
        verified_quote: card.verified_quote,
        title: card.suggested_title,
      });
      setConvertibleCards((prev) => prev.filter((c) => c.task_id !== card.task_id));
      onNotify?.(`Converted '${card.current_title}' to To Do.`, "success");
      if (onBoardChanged) await onBoardChanged();
    } catch (err) {
      setError(err.message || "Could not convert waiting card.");
    }
  };

  return (
    <section className="panel task-suggestions-panel" aria-labelledby="brief-tasks-heading">
      <div className="panel-head">
        <div>
          <h3 id="brief-tasks-heading">Brief → Task Suggestions &amp; Admin Review</h3>
          <p className="panel-hint">
            Only verified Confirmed points become work tasks. Unclear or Missing points become Waiting
            for client cards. Nothing enters the board until an admin approves.
          </p>
        </div>
        <Button variant="teal" size="sm" onClick={handleGenerate} disabled={generating}>
          {generating ? "Generating..." : "Generate task suggestions"}
        </Button>
      </div>

      {error && (
        <div className="alert-banner alert-error" role="alert">
          {error}
        </div>
      )}

      {!isAdmin && (
        <div className="alert-banner" role="note">
          Admin approval required: you can review pending suggestions here, and a workspace admin must approve them before cards join the board.
        </div>
      )}

      {loading ? (
        <p className="muted-note">Loading pending suggestions...</p>
      ) : suggestions.length > 0 ? (
        <div className="suggestions-review-list">
          {suggestions.map((s) => {
            const edit = edits[s.id] || {};
            const isWaiting = s.status === "Waiting for client";
            return (
              <div key={s.id} className="suggestion-row">
                <div className="suggestion-top">
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={Boolean(selected[s.id])}
                      onChange={(e) =>
                        setSelected((prev) => ({ ...prev, [s.id]: e.target.checked }))
                      }
                      disabled={!isAdmin}
                      aria-label={`Select suggestion ${s.title}`}
                    />
                    <Chip tone={isWaiting ? "amber" : "green"}>
                      {isWaiting ? "Waiting for client" : "From Confirmed brief"}
                    </Chip>
                  </label>
                  {s.suggestion_reason && (
                    <span className="muted-note">
                      Hint: <strong>{s.suggested_assignee_name || "None"}</strong> ({s.suggestion_reason})
                    </span>
                  )}
                </div>

                {s.source_quote && (
                  <div className="brief-quote-callout">
                    Verified quote: “{s.source_quote}”
                  </div>
                )}

                <div className="suggestion-fields">
                  <input
                    type="text"
                    className="text-input"
                    value={edit.title ?? s.title}
                    onChange={(e) => updateEdit(s.id, { title: e.target.value })}
                    disabled={!isAdmin}
                    aria-label={`Suggestion title ${s.title}`}
                  />
                  <select
                    className="select-input"
                    value={edit.assignee_id || ""}
                    onChange={(e) => updateEdit(s.id, { assignee_id: e.target.value })}
                    disabled={!isAdmin}
                    aria-label={`Assignee for ${s.title}`}
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  {isAdmin && s.suggested_assignee_id && edit.assignee_id !== s.suggested_assignee_id && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => updateEdit(s.id, { assignee_id: s.suggested_assignee_id })}
                    >
                      Use hint
                    </Button>
                  )}
                  <select
                    className="select-input"
                    value={edit.priority || "medium"}
                    onChange={(e) => updateEdit(s.id, { priority: e.target.value })}
                    disabled={!isAdmin}
                    aria-label={`Priority for ${s.title}`}
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    className="text-input"
                    style={{ maxWidth: "74px" }}
                    value={edit.weight ?? 1}
                    onChange={(e) => updateEdit(s.id, { weight: e.target.value })}
                    disabled={!isAdmin}
                    aria-label={`Weight for ${s.title}`}
                  />
                  <input
                    type="date"
                    className="text-input"
                    value={edit.due_date || ""}
                    onChange={(e) => updateEdit(s.id, { due_date: e.target.value })}
                    disabled={!isAdmin}
                    aria-label={`Due date for ${s.title}`}
                  />
                </div>
              </div>
            );
          })}

          {isAdmin ? (
            <div className="action-row">
              <Button
                variant="primary"
                onClick={() => handleApproveSelected(true)}
                disabled={submitting}
              >
                Approve selected
              </Button>
              <Button
                variant="danger-outline"
                onClick={() => handleApproveSelected(false)}
                disabled={submitting}
              >
                Reject selected
              </Button>
            </div>
          ) : (
            <div className="action-row">
              <Button variant="ghost" disabled title="Admins only">
                Approval requires Admin (Admins only)
              </Button>
            </div>
          )}
        </div>
      ) : (
        <p className="muted-note">No pending suggestions awaiting review.</p>
      )}

      <div className="waiting-convert-box">
        <form onSubmit={handleCheckConvertible} className="inline-form">
          <input
            type="text"
            className="text-input"
            value={recheckAnswers}
            onChange={(e) => setRecheckAnswers(e.target.value)}
            placeholder="Paste new client answers to check Waiting for client cards..."
            aria-label="Client answers for Waiting card check"
          />
          <Button type="submit" variant="secondary" size="sm" disabled={!recheckAnswers.trim()}>
            Check waiting cards
          </Button>
        </form>
        {convertibleCards.length > 0 && (
          <ul className="convertible-list">
            {convertibleCards.map((c) => (
              <li key={c.task_id} className="convertible-row">
                <span>
                  <strong>{c.current_title}</strong> → verified: “{c.verified_quote}”
                </span>
                {isAdmin && (
                  <Button size="sm" variant="teal" onClick={() => handleApproveConversion(c)}>
                    Approve conversion to To Do
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
