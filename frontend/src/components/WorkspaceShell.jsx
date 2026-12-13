import { useEffect, useState } from "react";
import {
  createWorkspace,
  deleteWorkspace,
  leaveWorkspace,
  listWorkspaces,
  renameWorkspace,
} from "../api.js";
import { useAuth } from "../context/AuthContext.jsx";
import BoardWorkspace from "./BoardWorkspace.jsx";
import MembersPanel from "./MembersPanel.jsx";
import MetricsDashboard from "./MetricsDashboard.jsx";
import PrivacyPanel from "./PrivacyPanel.jsx";

export default function WorkspaceShell({
  initialWorkspaceId = null,
  initialProjectId = "",
  initialTab = "board",
  onBackToBrief,
}) {
  const { user } = useAuth();
  const [activeSection, setActiveSection] = useState(initialTab);
  const [workspaces, setWorkspaces] = useState([]);
  const [selectedId, setSelectedId] = useState(initialWorkspaceId || "");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  const [renameDraft, setRenameDraft] = useState("");
  const [editingName, setEditingName] = useState(false);

  const selectedWorkspace =
    workspaces.find((ws) => ws.id === selectedId) || workspaces[0] || null;

  const loadWorkspaces = async (preferredId = null) => {
    setLoading(true);
    setError("");
    try {
      const data = await listWorkspaces();
      const rows = Array.isArray(data) ? data : [];
      setWorkspaces(rows);
      const target = preferredId || selectedId;
      if (rows.length > 0 && (!target || !rows.some((r) => r.id === target))) {
        setSelectedId(rows[0].id);
      } else if (preferredId && rows.some((r) => r.id === preferredId)) {
        setSelectedId(preferredId);
      } else if (rows.length === 0) {
        setSelectedId("");
      }
    } catch (err) {
      setError(err.message || "Could not load workspaces.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspaces(initialWorkspaceId);
  }, [initialWorkspaceId]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError("");
    setStatusMessage("");
    try {
      const created = await createWorkspace(newName.trim());
      setNewName("");
      setStatusMessage(`Created workspace "${created.name}".`);
      await loadWorkspaces(created.id);
    } catch (err) {
      setError(err.message || "Could not create workspace.");
    } finally {
      setCreating(false);
    }
  };

  const handleRename = async (e) => {
    e.preventDefault();
    if (!selectedWorkspace || !renameDraft.trim()) return;
    setError("");
    setStatusMessage("");
    try {
      const updated = await renameWorkspace(selectedWorkspace.id, renameDraft.trim());
      setEditingName(false);
      setStatusMessage(`Renamed workspace to "${updated.name}".`);
      await loadWorkspaces(updated.id);
    } catch (err) {
      setError(err.message || "Could not rename workspace.");
    }
  };

  const handleDelete = async () => {
    if (!selectedWorkspace) return;
    setError("");
    setStatusMessage("");
    try {
      await deleteWorkspace(selectedWorkspace.id);
      setStatusMessage(`Deleted workspace "${selectedWorkspace.name}".`);
      await loadWorkspaces();
    } catch (err) {
      setError(err.message || "Could not delete workspace.");
    }
  };

  const handleLeave = async () => {
    if (!selectedWorkspace) return;
    setError("");
    setStatusMessage("");
    try {
      await leaveWorkspace(selectedWorkspace.id);
      setStatusMessage(`Left workspace "${selectedWorkspace.name}".`);
      await loadWorkspaces();
    } catch (err) {
      setError(err.message || "Could not leave workspace.");
    }
  };

  const isAdmin = selectedWorkspace?.my_role === "admin";

  return (
    <div className="workspace-shell">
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

      <section className="panel workspace-switcher-bar" aria-label="Workspace switcher and actions">
        <div className="switcher-row">
          <div className="switcher-select-group">
            <label htmlFor="workspace-select" className="field-label">
              Active Workspace
            </label>
            <select
              id="workspace-select"
              className="select-input"
              value={selectedWorkspace?.id || ""}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setEditingName(false);
              }}
              disabled={loading || workspaces.length === 0}
            >
              {workspaces.length === 0 ? (
                <option value="">No workspaces yet</option>
              ) : (
                workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.my_role} · {ws.member_count})
                  </option>
                ))
              )}
            </select>
          </div>

          <form onSubmit={handleCreate} className="inline-form">
            <label htmlFor="new-workspace-name" className="sr-only">
              New workspace name
            </label>
            <input
              id="new-workspace-name"
              type="text"
              className="text-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New workspace name"
              minLength={2}
              maxLength={160}
            />
            <button type="submit" className="btn btn-primary" disabled={creating || newName.trim().length < 2}>
              {creating ? "Creating..." : "Create workspace"}
            </button>
          </form>
        </div>

        {selectedWorkspace && (
          <div className="workspace-meta-bar">
            <div className="workspace-title-group">
              <span className={`role-badge role-${selectedWorkspace.my_role}`}>
                {selectedWorkspace.my_role}
              </span>
              {selectedWorkspace.is_demo && <span className="demo-pill">DEMO</span>}
              {editingName ? (
                <form onSubmit={handleRename} className="inline-form">
                  <label htmlFor="rename-workspace-input" className="sr-only">
                    Rename workspace
                  </label>
                  <input
                    id="rename-workspace-input"
                    type="text"
                    className="text-input"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    minLength={2}
                  />
                  <button type="submit" className="btn btn-small btn-teal">
                    Save name
                  </button>
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    onClick={() => setEditingName(false)}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <h2 className="workspace-active-name">{selectedWorkspace.name}</h2>
              )}
            </div>

            <div className="action-row">
              {isAdmin && !editingName && (
                <>
                  <button
                    type="button"
                    className="btn btn-small btn-secondary"
                    onClick={() => {
                      setRenameDraft(selectedWorkspace.name);
                      setEditingName(true);
                    }}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="btn btn-small btn-danger-outline"
                    onClick={handleDelete}
                  >
                    Delete workspace
                  </button>
                </>
              )}
              <button type="button" className="btn btn-small btn-ghost" onClick={handleLeave}>
                Leave workspace
              </button>
              {onBackToBrief && (
                <button type="button" className="btn btn-small btn-secondary" onClick={onBackToBrief}>
                  Back to Brief Analyzer
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {loading && !selectedWorkspace ? (
        <section className="panel">
          <p className="muted-note">Loading your workspaces...</p>
        </section>
      ) : selectedWorkspace ? (
        <>
          <div className="workspace-subnav" role="tablist" aria-label="Workspace sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "board"}
              className={`tab-btn ${activeSection === "board" ? "tab-active" : ""}`}
              onClick={() => setActiveSection("board")}
            >
              Project Boards
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "members"}
              className={`tab-btn ${activeSection === "members" ? "tab-active" : ""}`}
              onClick={() => setActiveSection("members")}
            >
              Members &amp; Skills
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "metrics"}
              className={`tab-btn ${activeSection === "metrics" ? "tab-active" : ""}`}
              onClick={() => setActiveSection("metrics")}
            >
              Progress &amp; Contribution
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "privacy"}
              className={`tab-btn ${activeSection === "privacy" ? "tab-active" : ""}`}
              onClick={() => setActiveSection("privacy")}
            >
              Privacy &amp; Data
            </button>
          </div>

          {activeSection === "board" ? (
            <BoardWorkspace
              workspace={selectedWorkspace}
              currentUser={user}
              selectedProjectId={initialProjectId}
            />
          ) : activeSection === "metrics" ? (
            <MetricsDashboard
              workspace={selectedWorkspace}
              initialProjectId={initialProjectId}
            />
          ) : activeSection === "privacy" ? (
            <PrivacyPanel onDeleted={onBackToBrief} />
          ) : (
            <MembersPanel
              workspace={selectedWorkspace}
              onWorkspaceReload={() => loadWorkspaces(selectedWorkspace.id)}
            />
          )}
        </>
      ) : (
        <section className="panel empty-state">
          <h3>Create your first workspace</h3>
          <p className="panel-hint">
            Or ask a workspace admin for an email-bound invite link. Your anonymous brief analyzer always works without a workspace.
          </p>
        </section>
      )}
    </div>
  );
}
