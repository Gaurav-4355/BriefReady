import { useState } from "react";
import { deleteMyAccount, exportMyData } from "../api.js";
import { useAuth } from "../context/AuthContext.jsx";
import { Button } from "./ui/UiPrimitives.jsx";

export default function PrivacyPanel({ onDeleted }) {
  const { user, refreshAuth } = useAuth();
  const [exporting, setExporting] = useState(false);
  const [exportedPreview, setExportedPreview] = useState(null);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const handleExport = async () => {
    setExporting(true);
    setError("");
    try {
      const payload = await exportMyData();
      setExportedPreview(payload);
      try {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "briefready-my-data.json";
        a.click();
        URL.revokeObjectURL(url);
      } catch {
        // Preview shown below even if browser download API unavailable in test env
      }
      setStatusMessage("Exported your account and activity data.");
    } catch (err) {
      setError(err.message || "Could not export your data.");
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async (e) => {
    e.preventDefault();
    if (confirmText.trim().toUpperCase() !== "DELETE") return;
    setDeleting(true);
    setError("");
    try {
      await deleteMyAccount();
      await refreshAuth();
      if (onDeleted) onDeleted();
    } catch (err) {
      setError(err.message || "Could not delete your account.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="privacy-panel-stack">
      {error && (
        <div className="alert-banner alert-error" role="alert">
          {error}
        </div>
      )}
      {statusMessage && (
        <div className="alert-banner alert-success" role="status">
          {statusMessage}
        </div>
      )}

      <section className="panel" aria-labelledby="privacy-summary-heading">
        <h3 id="privacy-summary-heading">How BriefReady handles your data</h3>
        <ul className="privacy-facts-list">
          <li>
            <strong>Anonymous Brief Analyzer (/):</strong> Sends pasted text to the configured LLM API for analysis only. Nothing is stored in the database and request text is never logged. Local drafts stay only in your browser&apos;s localStorage.
          </li>
          <li>
            <strong>Signed-in Workspace Mode (/workspace):</strong> Stores your Google profile (email, name, Google sub ID, self-declared skills), hashed 7-day session tokens, workspaces/memberships, Kanban cards, comments, time logs, and any project briefs you explicitly save with consent.
          </li>
          <li>
            <strong>Who can see it:</strong> Only verified members of the workspace you belong to. Cross-workspace IDOR requests are rejected with HTTP 403. Role changes, invites, and deletions are recorded in <code>audit_log</code>.
          </li>
          <li>
            <strong>Retention:</strong> Data stays until you delete a project, workspace, or your account. Demo accounts reset daily.
          </li>
        </ul>
      </section>

      {user && (
        <>
          <section className="panel" aria-labelledby="export-data-heading">
            <h3 id="export-data-heading">Export my data</h3>
            <p className="panel-hint">
              Download a JSON archive of your profile, skills, workspace memberships, tasks, comments, and time entries.
            </p>
            <Button variant="teal" onClick={handleExport} disabled={exporting}>
              {exporting ? "Preparing export..." : "Export my data"}
            </Button>
            {exportedPreview && (
              <pre className="json-preview-box" aria-label="Exported data preview">
                {JSON.stringify(exportedPreview, null, 2)}
              </pre>
            )}
          </section>

          <section className="panel danger-panel" aria-labelledby="delete-account-heading">
            <h3 id="delete-account-heading">Delete my account and data</h3>
            <p className="panel-hint">
              Permanently deletes your user profile, sessions, comments, time logs, and any solo workspaces. Shared workspaces keep running (transfer admin role first if you are the only admin).
            </p>
            <form onSubmit={handleDeleteAccount} className="inline-form">
              <label htmlFor="delete-confirm-input" className="sr-only">
                Type DELETE to confirm account deletion
              </label>
              <input
                id="delete-confirm-input"
                type="text"
                className="text-input"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder='Type "DELETE" to confirm'
              />
              <Button
                type="submit"
                variant="danger-outline"
                disabled={deleting || confirmText.trim().toUpperCase() !== "DELETE"}
              >
                {deleting ? "Deleting..." : "Delete my account and data"}
              </Button>
            </form>
          </section>
        </>
      )}
    </div>
  );
}
