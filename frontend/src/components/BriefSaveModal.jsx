import { useEffect, useState } from "react";
import {
  generateTaskSuggestions,
  listWorkspaces,
  saveBriefToWorkspace,
} from "../api.js";
import { Button, Modal } from "./ui/UiPrimitives.jsx";

export default function BriefSaveModal({
  open,
  onClose,
  requestText,
  clientAnswersText,
  analysis,
  onSaved,
}) {
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [projectName, setProjectName] = useState("Client Project Brief");
  const [consentChecked, setConsentChecked] = useState(false);
  const [alsoGenerate, setAlsoGenerate] = useState(true);
  const [loadingWs, setLoadingWs] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setConsentChecked(false);
    setError("");
    setLoadingWs(true);
    listWorkspaces()
      .then((rows) => {
        const list = Array.isArray(rows) ? rows : [];
        setWorkspaces(list);
        if (list.length > 0) setWorkspaceId(list[0].id);
      })
      .catch((err) => setError(err.message || "Could not load your workspaces."))
      .finally(() => setLoadingWs(false));
  }, [open]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!consentChecked || !workspaceId || !projectName.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      const created = await saveBriefToWorkspace(workspaceId, {
        name: projectName.trim(),
        consent_stored_text: true,
        request_text: requestText,
        client_answers_text: clientAnswersText || "",
        points: analysis?.points || [],
        questions: analysis?.questions || [],
        brief: analysis?.brief || [],
      });
      if (alsoGenerate) {
        await generateTaskSuggestions(created.id);
      }
      onSaved(created);
    } catch (err) {
      setError(err.message || "Could not save brief to workspace.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Save brief to workspace"
      labelledBy="save-brief-modal-title"
    >
      {error && (
        <div className="alert-banner alert-error" role="alert">
          {error}
        </div>
      )}

      {loadingWs ? (
        <p className="muted-note">Loading your workspaces...</p>
      ) : workspaces.length === 0 ? (
        <p className="panel-hint">
          Create or join a workspace first on the Workspaces page before saving a project brief.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="stack-form">
          <div>
            <label htmlFor="save-ws-select" className="field-label">
              Target workspace
            </label>
            <select
              id="save-ws-select"
              className="select-input"
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value)}
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name} ({ws.my_role})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="save-project-name" className="field-label">
              Project name
            </label>
            <input
              id="save-project-name"
              type="text"
              className="text-input"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              minLength={2}
              maxLength={160}
              required
            />
          </div>

          <label className="consent-box">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
            />
            <span>
              This saves your request and brief on our server so your team can work on it. You can
              delete it anytime.
            </span>
          </label>

          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={alsoGenerate}
              onChange={(e) => setAlsoGenerate(e.target.checked)}
            />
            <span>Generate pending task suggestions for admin review</span>
          </label>

          <div className="action-row">
            <Button
              type="submit"
              variant="primary"
              disabled={submitting || !consentChecked || projectName.trim().length < 2}
            >
              {submitting ? "Saving..." : "Save to workspace"}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
