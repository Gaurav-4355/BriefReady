import { useEffect, useState } from "react";
import {
  createWorkspace,
  deleteWorkspace,
  leaveWorkspace,
  listMembers,
  listProjects,
  listWorkspaces,
  renameWorkspace,
} from "../api.js";
import { useAuth } from "../context/AuthContext.jsx";
import BoardWorkspace from "./BoardWorkspace.jsx";
import MembersPanel from "./MembersPanel.jsx";
import MetricsDashboard from "./MetricsDashboard.jsx";
import PrivacyPanel from "./PrivacyPanel.jsx";
import TaskSuggestionsPanel from "./TaskSuggestionsPanel.jsx";

export default function WorkspaceShell({
  initialWorkspaceId = null,
  initialProjectId = "",
  initialTab = "board",
  onBackToBrief,
}) {
  const { user, demoLoginEnabled, switchDemoRole, setActiveWorkspace } = useAuth();
  const [activeSection, setActiveSection] = useState(initialTab);
  const [workspaces, setWorkspaces] = useState([]);
  const [selectedId, setSelectedId] = useState(initialWorkspaceId || "");
  const [workspaceProjects, setWorkspaceProjects] = useState([]);
  const [workspaceMembers, setWorkspaceMembers] = useState([]);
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
  const effectiveRoleLabel = selectedWorkspace
    ? isAdmin
      ? "Admin"
      : "Member"
    : user?.demo_role === "member"
    ? "Member"
    : "Admin";

  useEffect(() => {
    setActiveWorkspace(selectedWorkspace || null);
  }, [selectedWorkspace, setActiveWorkspace]);

  useEffect(() => {
    loadWorkspaces(initialWorkspaceId);
  }, [initialWorkspaceId, user?.id]);

  useEffect(() => {
    if (!isAdmin && ["invites", "suggestions", "settings"].includes(activeSection)) {
      setActiveSection("board");
    }
  }, [isAdmin, activeSection]);

  useEffect(() => {
    if (!selectedWorkspace?.id) {
      setWorkspaceProjects([]);
      setWorkspaceMembers([]);
      return;
    }
    listProjects(selectedWorkspace.id)
      .then((rows) => setWorkspaceProjects(Array.isArray(rows) ? rows : []))
      .catch(() => setWorkspaceProjects([]));
    listMembers(selectedWorkspace.id)
      .then((rows) => setWorkspaceMembers(Array.isArray(rows) ? rows : []))
      .catch(() => setWorkspaceMembers([]));
  }, [selectedWorkspace?.id]);

  const briefProject =
    workspaceProjects.find((p) => p.id === initialProjectId && p.has_brief) ||
    workspaceProjects.find((p) => p.has_brief) ||
    workspaceProjects[0] ||
    null;

  return (
    <div className="workspace-shell">
      {user?.is_demo && (
        <div
          className={`demo-role-banner demo-banner-${isAdmin ? "admin" : "member"}`}
          role="status"
        >
          <span>
            <strong>You are viewing the demo as {effectiveRoleLabel}</strong> (sandbox resets daily).
          </span>
          {demoLoginEnabled && (
            <button
              type="button"
              className="btn btn-small btn-secondary"
              onClick={() => switchDemoRole(isAdmin ? "member" : "admin")}
            >
              Switch demo role to {isAdmin ? "Member" : "Admin"}
            </button>
          )}
        </div>
      )}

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

      {selectedWorkspace && (
        <section className={`panel role-help-card role-help-${isAdmin ? "admin" : "member"}`} aria-label="Role permissions guide">
          <div className="role-help-head">
            <span className={`role-badge role-${selectedWorkspace.my_role}`}>
              {isAdmin ? "Admin" : "Member"}
            </span>
            <strong>What can I do as {isAdmin ? "Admin" : "Member"}?</strong>
          </div>
          {isAdmin ? (
            <p className="panel-hint" style={{ margin: "0.35rem 0 0" }}>
              Full workspace control: create/rename/delete workspaces &amp; projects, invite &amp; manage members, approve AI task suggestions, move or weight any card, and inspect all team metrics.
            </p>
          ) : (
            <p className="panel-hint" style={{ margin: "0.35rem 0 0" }}>
              Contributor access: view workspace boards and <strong>My tasks</strong>, create cards, edit/move cards assigned to or created by you, log time, comment, and view your own contribution detail + team totals. Admin-only endpoints are enforced with HTTP 403 on the server.
            </p>
          )}
        </section>
      )}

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
              Boards
            </button>
            {!isAdmin && (
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === "mytasks"}
                className={`tab-btn ${activeSection === "mytasks" ? "tab-active" : ""}`}
                onClick={() => setActiveSection("mytasks")}
              >
                My tasks
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "members"}
              className={`tab-btn ${activeSection === "members" ? "tab-active" : ""}`}
              onClick={() => setActiveSection("members")}
            >
              Members
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSection === "invites"}
                  className={`tab-btn ${activeSection === "invites" ? "tab-active" : ""}`}
                  onClick={() => setActiveSection("invites")}
                >
                  Invites
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSection === "suggestions"}
                  className={`tab-btn ${activeSection === "suggestions" ? "tab-active" : ""}`}
                  onClick={() => setActiveSection("suggestions")}
                >
                  Task suggestions
                </button>
              </>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "metrics"}
              className={`tab-btn ${activeSection === "metrics" ? "tab-active" : ""}`}
              onClick={() => setActiveSection("metrics")}
            >
              Dashboard
            </button>
            {isAdmin && (
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === "settings"}
                className={`tab-btn ${activeSection === "settings" ? "tab-active" : ""}`}
                onClick={() => setActiveSection("settings")}
              >
                Workspace settings
              </button>
            )}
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

          {activeSection === "board" || activeSection === "mytasks" ? (
            <BoardWorkspace
              workspace={selectedWorkspace}
              currentUser={user}
              selectedProjectId={initialProjectId}
              forceMyTasks={activeSection === "mytasks"}
            />
          ) : activeSection === "metrics" ? (
            <MetricsDashboard
              workspace={selectedWorkspace}
              initialProjectId={initialProjectId}
            />
          ) : activeSection === "privacy" ? (
            <PrivacyPanel onDeleted={onBackToBrief} />
          ) : activeSection === "suggestions" && isAdmin ? (
            briefProject ? (
              <TaskSuggestionsPanel
                project={briefProject}
                members={workspaceMembers}
                isAdmin={isAdmin}
                onBoardChanged={() => loadWorkspaces(selectedWorkspace.id)}
              />
            ) : (
              <section className="panel">
                <p className="muted-note">
                  No saved brief projects yet. Save a verified brief from the main analyzer to review AI task suggestions here.
                </p>
              </section>
            )
          ) : activeSection === "settings" && isAdmin ? (
            <section className="panel" aria-label="Workspace settings">
              <h3>Workspace settings</h3>
              <p className="panel-hint">
                Manage workspace identity and membership settings. Admin-only actions here return HTTP 403 for members on the server.
              </p>
              <form onSubmit={handleRename} className="inline-form">
                <input
                  type="text"
                  className="text-input"
                  value={renameDraft || selectedWorkspace.name}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  minLength={2}
                  aria-label="Workspace name setting"
                />
                <button type="submit" className="btn btn-teal">
                  Save workspace name
                </button>
                <button type="button" className="btn btn-danger-outline" onClick={handleDelete}>
                  Delete workspace
                </button>
              </form>
            </section>
          ) : (
            <MembersPanel
              workspace={selectedWorkspace}
              mode={activeSection === "invites" ? "invites" : "all"}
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
