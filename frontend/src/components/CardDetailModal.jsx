import { useEffect, useState } from "react";
import {
  addTaskChecklist,
  addTaskComment,
  assignTask,
  deleteChecklistItem,
  deleteTask,
  logManualTaskTime,
  moveTask,
  startTaskTimer,
  stopTaskTimer,
  updateChecklistItem,
  updateTask,
} from "../api.js";
import { Avatar, Button, Chip, Modal } from "./ui/UiPrimitives.jsx";

export default function CardDetailModal({
  task,
  columns,
  members,
  activity,
  currentUser,
  isAdmin,
  onClose,
  onTaskUpdated,
  onTaskDeleted,
  onNotify,
}) {
  const [title, setTitle] = useState(task?.title || "");
  const [description, setDescription] = useState(task?.description || "");
  const [priority, setPriority] = useState(task?.priority || "medium");
  const [dueDate, setDueDate] = useState(task?.due_date ? task.due_date.slice(0, 10) : "");
  const [labelsInput, setLabelsInput] = useState((task?.labels || []).join(", "));
  const [weight, setWeight] = useState(task?.weight ?? 1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [newCheckText, setNewCheckText] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [timerNote, setTimerNote] = useState("");
  const [manualStart, setManualStart] = useState("");
  const [manualEnd, setManualEnd] = useState("");
  const [manualNote, setManualNote] = useState("");

  useEffect(() => {
    if (!task) return;
    setTitle(task.title || "");
    setDescription(task.description || "");
    setPriority(task.priority || "medium");
    setDueDate(task.due_date ? task.due_date.slice(0, 10) : "");
    setLabelsInput((task.labels || []).join(", "));
    setWeight(task.weight ?? 1);
    setError("");
  }, [task]);

  if (!task) return null;

  const canEditTask =
    isAdmin || task.assignee_id === currentUser?.id || task.created_by === currentUser?.id;

  const runningTimer = (task.time_entries || []).find(
    (entry) => entry.user_id === currentUser?.id && !entry.ended_at
  );

  const taskActivity = (activity || []).filter((item) => item.task_id === task.id);

  const handleSaveDetails = async (e) => {
    e.preventDefault();
    if (!canEditTask) return;
    setSaving(true);
    setError("");
    try {
      const parsedLabels = labelsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        version: task.version,
        title: title.trim(),
        description,
        priority,
        labels: parsedLabels,
        ...(dueDate ? { due_date: `${dueDate}T12:00:00Z` } : { clear_due_date: true }),
      };
      if (isAdmin) {
        payload.weight = Number(weight) || 1;
      }
      const updated = await updateTask(task.id, payload);
      onTaskUpdated(updated);
      onNotify("Saved card details.", "success");
    } catch (err) {
      setError(err.message || "Could not save task changes.");
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (nextStatus) => {
    if (!canEditTask || nextStatus === task.status) return;
    setError("");
    try {
      const updated = await moveTask(task.id, { version: task.version, status: nextStatus });
      onTaskUpdated(updated);
      onNotify(`Moved '${task.title}' to ${nextStatus}.`, "success");
    } catch (err) {
      setError(err.message || "Could not move task.");
    }
  };

  const handleAssigneeChange = async (nextAssignee) => {
    if (!canEditTask) return;
    setError("");
    try {
      const updated = await assignTask(task.id, task.version, nextAssignee || null);
      onTaskUpdated(updated);
      onNotify("Updated task assignee.", "success");
    } catch (err) {
      setError(err.message || "Could not update assignee.");
    }
  };

  const handleAddChecklist = async (e) => {
    e.preventDefault();
    if (!canEditTask || !newCheckText.trim()) return;
    setError("");
    try {
      const created = await addTaskChecklist(task.id, newCheckText.trim());
      setNewCheckText("");
      onTaskUpdated({
        ...task,
        checklist_items: [...(task.checklist_items || []), created],
      });
    } catch (err) {
      setError(err.message || "Could not add checklist item.");
    }
  };

  const handleToggleChecklist = async (item) => {
    if (!canEditTask) return;
    setError("");
    try {
      const updatedItem = await updateChecklistItem(item.id, { done: !item.done });
      onTaskUpdated({
        ...task,
        checklist_items: (task.checklist_items || []).map((c) =>
          c.id === item.id ? updatedItem : c
        ),
      });
    } catch (err) {
      setError(err.message || "Could not toggle checklist item.");
    }
  };

  const handleDeleteChecklist = async (itemId) => {
    if (!canEditTask) return;
    setError("");
    try {
      await deleteChecklistItem(itemId);
      onTaskUpdated({
        ...task,
        checklist_items: (task.checklist_items || []).filter((c) => c.id !== itemId),
      });
    } catch (err) {
      setError(err.message || "Could not delete checklist item.");
    }
  };

  const handleAddComment = async (e) => {
    e.preventDefault();
    if (!commentBody.trim()) return;
    setError("");
    try {
      const created = await addTaskComment(task.id, commentBody.trim());
      setCommentBody("");
      onTaskUpdated({
        ...task,
        comments: [...(task.comments || []), created],
      });
    } catch (err) {
      setError(err.message || "Could not add comment.");
    }
  };

  const handleStartTimer = async () => {
    setError("");
    try {
      const entry = await startTaskTimer(task.id, timerNote);
      setTimerNote("");
      onTaskUpdated({
        ...task,
        time_entries: [...(task.time_entries || []), entry],
      });
      onNotify("Timer started.", "info");
    } catch (err) {
      setError(err.message || "Could not start timer.");
    }
  };

  const handleStopTimer = async () => {
    if (!runningTimer) return;
    setError("");
    try {
      const stopped = await stopTaskTimer(runningTimer.id);
      const nextEntries = (task.time_entries || []).map((t) =>
        t.id === stopped.id ? stopped : t
      );
      const nextTotal = nextEntries.reduce((sum, item) => sum + (item.minutes || 0), 0);
      onTaskUpdated({
        ...task,
        time_entries: nextEntries,
        total_minutes: nextTotal,
      });
      onNotify(`Timer stopped (${stopped.minutes} min logged).`, "success");
    } catch (err) {
      setError(err.message || "Could not stop timer.");
    }
  };

  const handleManualTime = async (e) => {
    e.preventDefault();
    if (!manualStart || !manualEnd) {
      setError("Enter both start and end timestamps.");
      return;
    }
    setError("");
    try {
      const created = await logManualTaskTime(task.id, {
        started_at: new Date(manualStart).toISOString(),
        ended_at: new Date(manualEnd).toISOString(),
        note: manualNote,
      });
      setManualStart("");
      setManualEnd("");
      setManualNote("");
      const nextEntries = [...(task.time_entries || []), created];
      const nextTotal = nextEntries.reduce((sum, item) => sum + (item.minutes || 0), 0);
      onTaskUpdated({
        ...task,
        time_entries: nextEntries,
        total_minutes: nextTotal,
      });
      onNotify(`Logged ${created.minutes} min.`, "success");
    } catch (err) {
      setError(err.message || "Could not log manual time.");
    }
  };

  const handleDeleteCard = async () => {
    if (!canEditTask) return;
    setError("");
    try {
      await deleteTask(task.id);
      onTaskDeleted(task.id);
      onNotify(`Deleted '${task.title}'.`, "info");
      onClose();
    } catch (err) {
      setError(err.message || "Could not delete task.");
    }
  };

  return (
    <Modal
      open={Boolean(task)}
      onClose={onClose}
      title={task.title}
      labelledBy="card-modal-title"
      className="card-detail-modal"
    >
      {error && (
        <div className="alert-banner alert-error" role="alert">
          {error}
        </div>
      )}

      {task.source_quote && (
        <div className="brief-quote-callout" role="note">
          <strong>From the confirmed brief:</strong> “{task.source_quote}”
        </div>
      )}

      <div className="modal-grid">
        <div className="modal-main-col">
          <form onSubmit={handleSaveDetails} className="stack-form">
            <div>
              <label htmlFor="modal-task-title" className="field-label">
                Card title
              </label>
              <input
                id="modal-task-title"
                type="text"
                className="text-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={!canEditTask}
                required
              />
            </div>

            <div>
              <label htmlFor="modal-task-desc" className="field-label">
                Description
              </label>
              <textarea
                id="modal-task-desc"
                rows={4}
                className="text-input"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={!canEditTask}
                placeholder="Add implementation notes..."
              />
            </div>

            <div className="modal-fields-row">
              <div>
                <label htmlFor="modal-task-status" className="field-label">
                  Column
                </label>
                <select
                  id="modal-task-status"
                  className="select-input"
                  value={task.status}
                  onChange={(e) => handleStatusChange(e.target.value)}
                  disabled={!canEditTask}
                >
                  {columns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="modal-task-assignee" className="field-label">
                  Assignee
                </label>
                <select
                  id="modal-task-assignee"
                  className="select-input"
                  value={task.assignee_id || ""}
                  onChange={(e) => handleAssigneeChange(e.target.value)}
                  disabled={!canEditTask}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="modal-task-priority" className="field-label">
                  Priority
                </label>
                <select
                  id="modal-task-priority"
                  className="select-input"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  disabled={!canEditTask}
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>

              <div>
                <label htmlFor="modal-task-due" className="field-label">
                  Due date
                </label>
                <input
                  id="modal-task-due"
                  type="date"
                  className="text-input"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  disabled={!canEditTask}
                />
              </div>

              <div>
                <label htmlFor="modal-task-weight" className="field-label">
                  Weight {isAdmin ? "(Admin)" : "(Admin only)"}
                </label>
                <input
                  id="modal-task-weight"
                  type="number"
                  min={1}
                  max={20}
                  className="text-input"
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  disabled={!isAdmin}
                />
              </div>
            </div>

            <div>
              <label htmlFor="modal-task-labels" className="field-label">
                Labels (comma separated)
              </label>
              <input
                id="modal-task-labels"
                type="text"
                className="text-input"
                value={labelsInput}
                onChange={(e) => setLabelsInput(e.target.value)}
                disabled={!canEditTask}
                placeholder="frontend, design"
              />
            </div>

            {canEditTask && (
              <div className="action-row">
                <Button type="submit" variant="primary" disabled={saving}>
                  {saving ? "Saving..." : "Save card"}
                </Button>
                <Button variant="danger-outline" onClick={handleDeleteCard}>
                  Delete card
                </Button>
              </div>
            )}
          </form>

          <section className="modal-section" aria-labelledby="modal-checklist-heading">
            <h3 id="modal-checklist-heading">Checklist</h3>
            <ul className="modal-checklist">
              {(task.checklist_items || []).map((item) => (
                <li key={item.id} className="modal-checklist-row">
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={Boolean(item.done)}
                      onChange={() => handleToggleChecklist(item)}
                      disabled={!canEditTask}
                    />
                    <span className={item.done ? "strike-text" : ""}>{item.text}</span>
                  </label>
                  {canEditTask && (
                    <button
                      type="button"
                      className="chip-remove"
                      aria-label={`Remove checklist ${item.text}`}
                      onClick={() => handleDeleteChecklist(item.id)}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {canEditTask && (
              <form onSubmit={handleAddChecklist} className="inline-form">
                <input
                  type="text"
                  className="text-input"
                  value={newCheckText}
                  onChange={(e) => setNewCheckText(e.target.value)}
                  placeholder="Add checklist item"
                  aria-label="New checklist item"
                />
                <Button type="submit" variant="teal" size="sm" disabled={!newCheckText.trim()}>
                  Add
                </Button>
              </form>
            )}
          </section>

          <section className="modal-section" aria-labelledby="modal-comments-heading">
            <h3 id="modal-comments-heading">Comments ({(task.comments || []).length})</h3>
            <ul className="modal-comments-list">
              {(task.comments || []).map((c) => (
                <li key={c.id} className="modal-comment-row">
                  <div className="comment-meta">
                    <Avatar name={c.author_name} src={c.author_avatar_url} size="sm" />
                    <strong>{c.author_name}</strong>
                    <span className="muted-note">
                      {new Date(c.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="comment-body">{c.body}</p>
                </li>
              ))}
            </ul>
            <form onSubmit={handleAddComment} className="inline-form">
              <input
                type="text"
                className="text-input"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Write a comment..."
                aria-label="Write a comment"
              />
              <Button type="submit" variant="secondary" size="sm" disabled={!commentBody.trim()}>
                Post
              </Button>
            </form>
          </section>
        </div>

        <aside className="modal-side-col">
          <section className="modal-section" aria-labelledby="modal-time-heading">
            <h3 id="modal-time-heading">Time tracker ({task.total_minutes || 0} min)</h3>
            {runningTimer ? (
              <div className="timer-active-box">
                <Chip tone="green">Timer running</Chip>
                <Button variant="danger-outline" size="sm" onClick={handleStopTimer}>
                  Stop timer
                </Button>
              </div>
            ) : (
              <div className="inline-form">
                <input
                  type="text"
                  className="text-input"
                  value={timerNote}
                  onChange={(e) => setTimerNote(e.target.value)}
                  placeholder="Timer note (optional)"
                  aria-label="Timer note"
                />
                <Button variant="teal" size="sm" onClick={handleStartTimer}>
                  Start timer
                </Button>
              </div>
            )}

            <form onSubmit={handleManualTime} className="stack-form" style={{ marginTop: "0.75rem" }}>
              <label className="field-label" htmlFor="manual-start">
                Log manual time
              </label>
              <input
                id="manual-start"
                type="datetime-local"
                className="text-input"
                value={manualStart}
                onChange={(e) => setManualStart(e.target.value)}
                aria-label="Manual start time"
              />
              <input
                id="manual-end"
                type="datetime-local"
                className="text-input"
                value={manualEnd}
                onChange={(e) => setManualEnd(e.target.value)}
                aria-label="Manual end time"
              />
              <input
                type="text"
                className="text-input"
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                placeholder="Work note"
                aria-label="Manual time note"
              />
              <Button type="submit" variant="secondary" size="sm">
                Log time
              </Button>
            </form>

            {(task.time_entries || []).length > 0 && (
              <ul className="time-log-list">
                {task.time_entries.map((te) => (
                  <li key={te.id} className="time-log-row">
                    <span>
                      <strong>{te.user_name}</strong>: {te.minutes ? `${te.minutes} min` : "active"}
                    </span>
                    {te.note && <span className="muted-note">{te.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="modal-section" aria-labelledby="modal-activity-heading">
            <h3 id="modal-activity-heading">Activity</h3>
            {taskActivity.length === 0 ? (
              <p className="muted-note">No activity recorded yet.</p>
            ) : (
              <ul className="activity-feed">
                {taskActivity.slice(0, 10).map((act) => (
                  <li key={act.id} className="activity-row">
                    <span>{act.summary}</span>
                    <span className="muted-note">
                      {act.user_name} · {new Date(act.created_at).toLocaleTimeString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </Modal>
  );
}
