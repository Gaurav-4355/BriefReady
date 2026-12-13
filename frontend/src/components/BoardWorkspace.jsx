import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  buildProjectWebSocketUrl,
  createProject,
  createTask,
  deleteProject,
  getProjectBoard,
  listProjects,
  moveTask,
  pollProjectChanges,
} from "../api.js";
import CardDetailModal from "./CardDetailModal.jsx";
import TaskSuggestionsPanel from "./TaskSuggestionsPanel.jsx";
import { Avatar, Button, Chip, EmptyState, Modal, Skeleton, Toast } from "./ui/UiPrimitives.jsx";

const DEFAULT_COLUMNS = [
  "Backlog",
  "To Do",
  "In Progress",
  "Review",
  "Done",
  "Waiting for client",
];

function getDueState(dueDateIso, status) {
  if (!dueDateIso || status === "Done") return null;
  const dueMs = new Date(dueDateIso).getTime();
  if (Number.isNaN(dueMs)) return null;
  const diffDays = (dueMs - Date.now()) / (1000 * 3600 * 24);
  if (diffDays < 0) return "overdue";
  if (diffDays <= 2) return "soon";
  return "normal";
}

function SortableTaskCard({ task, onOpen }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { task },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : 1,
  };

  const doneCount = (task.checklist_items || []).filter((c) => c.done).length;
  const totalCheck = (task.checklist_items || []).length;
  const dueState = getDueState(task.due_date, task.status);

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`kanban-card priority-border-${task.priority}`}
    >
      <div className="kanban-card-top">
        <div className="card-top-left">
          <button
            type="button"
            className="drag-handle-btn"
            aria-label={`Drag card ${task.title}`}
            title="Drag card (Space + Arrow keys)"
            {...attributes}
            {...listeners}
          >
            ⋮⋮
          </button>
          <Chip tone={task.priority === "high" ? "red" : task.priority === "low" ? "teal" : "amber"}>
            {task.priority}
          </Chip>
        </div>
        <span className="weight-badge" title="Admin-set task weight">
          w:{task.weight}
        </span>
      </div>

      <button
        type="button"
        className="kanban-card-title-btn"
        onClick={() => onOpen(task)}
      >
        {task.title}
      </button>

      {task.labels && task.labels.length > 0 && (
        <div className="chip-row">
          {task.labels.map((lbl) => (
            <span key={lbl} className="label-pill">
              {lbl}
            </span>
          ))}
        </div>
      )}

      <div className="kanban-card-footer">
        <div className="card-meta-icons">
          {task.due_date && (
            <span className={`due-chip due-${dueState || "normal"}`}>
              {new Date(task.due_date).toLocaleDateString()}
            </span>
          )}
          {totalCheck > 0 && (
            <span className="meta-pill" aria-label="Checklist progress">
              ✓ {doneCount}/{totalCheck}
            </span>
          )}
          {(task.comments || []).length > 0 && (
            <span className="meta-pill" aria-label="Comment count">
              💬 {task.comments.length}
            </span>
          )}
          {(task.total_minutes || 0) > 0 && (
            <span className="meta-pill" aria-label="Time logged">
              ⏱ {task.total_minutes}m
            </span>
          )}
        </div>
        {task.assignee_name && (
          <Avatar name={task.assignee_name} src={task.assignee_avatar_url} size="sm" />
        )}
      </div>
    </article>
  );
}

function KanbanColumn({
  columnName,
  tasks,
  collapsed,
  onToggleCollapse,
  onOpenTask,
  onAddCard,
  quickAddOpen,
  setQuickAddOpen,
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${columnName}` });
  const [draftTitle, setDraftTitle] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    if (quickAddOpen && inputRef.current) {
      inputRef.current.focus();
    }
  }, [quickAddOpen]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!draftTitle.trim()) return;
    await onAddCard(columnName, draftTitle.trim());
    setDraftTitle("");
    setQuickAddOpen(null);
  };

  const isWaiting = columnName === "Waiting for client";

  return (
    <section
      ref={setNodeRef}
      aria-label={`${columnName} column`}
      className={`kanban-column ${isWaiting ? "kanban-column-waiting" : ""} ${
        isOver ? "kanban-column-over" : ""
      } ${collapsed ? "kanban-column-collapsed" : ""}`}
    >
      <header className="kanban-column-head">
        <div className="column-title-wrap">
          <h3 className="column-title">{columnName}</h3>
          <span className="column-count">{tasks.length}</span>
        </div>
        <button
          type="button"
          className="btn btn-small btn-ghost"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${columnName}`}
        >
          {collapsed ? "▸" : "▾"}
        </button>
      </header>

      {isWaiting && !collapsed && (
        <div className="waiting-client-note">Blocked until client confirms</div>
      )}

      {!collapsed && (
        <>
          <SortableContext
            items={tasks.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="kanban-column-list">
              {tasks.map((task) => (
                <SortableTaskCard key={task.id} task={task} onOpen={onOpenTask} />
              ))}
            </div>
          </SortableContext>

          {quickAddOpen ? (
            <form onSubmit={handleSubmit} className="inline-add-card-form">
              <input
                ref={inputRef}
                type="text"
                className="text-input"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Enter card title..."
                aria-label={`New card title in ${columnName}`}
              />
              <div className="action-row">
                <Button type="submit" variant="primary" size="sm">
                  Add card
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setQuickAddOpen(null)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              className="add-card-trigger"
              onClick={() => setQuickAddOpen(columnName)}
            >
              + Add card
            </button>
          )}
        </>
      )}
    </section>
  );
}

export default function BoardWorkspace({
  workspace,
  currentUser,
  projects: externalProjects = null,
  selectedProjectId: externalProjectId = "",
  onSelectProjectId: externalOnSelectProject = null,
  onProjectsReload = null,
  forceMyTasks = false,
}) {
  const isAdmin = workspace?.my_role === "admin";
  const [projects, setProjects] = useState(externalProjects || []);
  const [selectedProjectId, setSelectedProjectId] = useState(externalProjectId || "");
  const [newProjectName, setNewProjectName] = useState("");
  const [creatingProject, setCreatingProject] = useState(false);

  const [board, setBoard] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  // Toolbar & views
  const [viewMode, setViewMode] = useState("board"); // board | list | calendar
  const [searchQuery, setSearchQuery] = useState("");
  const [filterAssignee, setFilterAssignee] = useState("all");
  const [filterPriority, setFilterPriority] = useState("all");
  const [filterLabel, setFilterLabel] = useState("all");
  const [filterDue, setFilterDue] = useState("all");
  const [myTasksOnly, setMyTasksOnly] = useState(false);

  const [collapsedCols, setCollapsedCols] = useState({});
  const [quickAddColumn, setQuickAddColumn] = useState(null);
  const [activeTaskId, setActiveTaskId] = useState(null);
  const [activeDragTask, setActiveDragTask] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);

  // Realtime status
  const [connectionState, setConnectionState] = useState("connecting"); // connected | reconnecting
  const [presence, setPresence] = useState([]);
  const lastSyncRef = useRef(null);
  const searchInputRef = useRef(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const notify = useCallback((message, tone = "info") => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    setMyTasksOnly(Boolean(forceMyTasks));
  }, [forceMyTasks]);

  useEffect(() => {
    if (externalProjects) {
      setProjects(externalProjects);
    }
  }, [externalProjects]);

  useEffect(() => {
    if (externalProjectId !== undefined && externalProjectId !== "") {
      setSelectedProjectId(externalProjectId);
    }
  }, [externalProjectId]);

  const loadProjects = useCallback(async () => {
    if (!workspace?.id) return;
    try {
      const list = await listProjects(workspace.id);
      const rows = Array.isArray(list) ? list : [];
      setProjects(rows);
      if (rows.length > 0 && (!selectedProjectId || !rows.some((r) => r.id === selectedProjectId))) {
        setSelectedProjectId(rows[0].id);
        if (externalOnSelectProject) externalOnSelectProject(rows[0].id);
      } else if (rows.length === 0) {
        setSelectedProjectId("");
        setBoard(null);
        setTasks([]);
      }
    } catch (err) {
      setError(err.message || "Could not load projects.");
    }
  }, [workspace?.id, selectedProjectId, externalOnSelectProject]);

  useEffect(() => {
    if (!externalProjects) {
      loadProjects();
    }
  }, [workspace?.id, externalProjects, loadProjects]);

  const loadBoard = useCallback(async () => {
    if (!selectedProjectId) return;
    setLoadingBoard(true);
    setError("");
    try {
      const data = await getProjectBoard(selectedProjectId);
      setBoard(data);
      setTasks(data.tasks || []);
      setPresence(data.presence || []);
      lastSyncRef.current = data.server_time || new Date().toISOString();
    } catch (err) {
      setError(err.message || "Could not load project board.");
    } finally {
      setLoadingBoard(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  // WebSocket + polling fallback with reconnect backoff
  useEffect(() => {
    if (!selectedProjectId || typeof window === "undefined") return undefined;

    let closedByUser = false;
    let ws = null;
    let pollTimer = null;
    let reconnectTimer = null;
    let attempt = 0;

    const runPoll = async () => {
      try {
        const res = await pollProjectChanges(selectedProjectId, lastSyncRef.current);
        lastSyncRef.current = res.server_time || lastSyncRef.current;
        if (Array.isArray(res.presence)) setPresence(res.presence);
        if (Array.isArray(res.tasks) && res.tasks.length > 0) {
          setTasks((prev) => {
            const byId = new Map(prev.map((t) => [t.id, t]));
            res.tasks.forEach((t) => byId.set(t.id, t));
            return Array.from(byId.values()).sort((a, b) => a.position - b.position);
          });
        }
      } catch {
        // silent background poll retry
      }
    };

    const startPollingFallback = () => {
      setConnectionState("reconnecting");
      if (!pollTimer) {
        pollTimer = window.setInterval(runPoll, 5000);
      }
    };

    const connectWs = () => {
      if (closedByUser || typeof window.WebSocket !== "function") {
        startPollingFallback();
        return;
      }
      const wsUrl = buildProjectWebSocketUrl(selectedProjectId);
      if (!wsUrl) {
        startPollingFallback();
        return;
      }
      try {
        ws = new window.WebSocket(wsUrl);
      } catch {
        startPollingFallback();
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        setConnectionState("connected");
        if (pollTimer) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (Array.isArray(msg.presence)) {
            setPresence(msg.presence);
          }
          if (msg.type === "task.created" && msg.payload?.task) {
            const incoming = msg.payload.task;
            setTasks((prev) => {
              if (prev.some((t) => t.id === incoming.id)) {
                return prev.map((t) => (t.id === incoming.id ? incoming : t));
              }
              return [...prev, incoming].sort((a, b) => a.position - b.position);
            });
          } else if (
            (msg.type === "task.updated" ||
              msg.type === "task.moved" ||
              msg.type === "comment.created") &&
            msg.payload?.task
          ) {
            const updated = msg.payload.task;
            setTasks((prev) =>
              prev
                .map((t) => (t.id === updated.id ? updated : t))
                .sort((a, b) => a.position - b.position)
            );
          } else if (msg.type === "task.deleted" && msg.payload?.task_id) {
            setTasks((prev) => prev.filter((t) => t.id !== msg.payload.task_id));
          }
        } catch {
          // ignore malformed ws packet
        }
      };

      ws.onerror = () => {
        startPollingFallback();
      };

      ws.onclose = () => {
        if (closedByUser) return;
        startPollingFallback();
        const delayMs = Math.min(15000, 1000 * 2 ** Math.min(attempt, 4));
        attempt += 1;
        reconnectTimer = window.setTimeout(connectWs, delayMs);
      };
    };

    connectWs();

    return () => {
      closedByUser = true;
      if (pollTimer) window.clearInterval(pollTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws && ws.readyState < 2) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [selectedProjectId]);

  // Global keyboard shortcuts: N = new card, / = focus search, ? = help
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      const inInput = tag === "input" || tag === "textarea" || tag === "select";
      if (e.key === "Escape") {
        setHelpOpen(false);
        return;
      }
      if (inInput) return;

      if (e.key === "/" && searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current.focus();
      } else if ((e.key === "n" || e.key === "N") && selectedProjectId) {
        e.preventDefault();
        setViewMode("board");
        setQuickAddColumn("Backlog");
      } else if (e.key === "?") {
        e.preventDefault();
        setHelpOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedProjectId]);

  const handleCreateProject = async (e) => {
    e.preventDefault();
    if (!workspace?.id || !newProjectName.trim()) return;
    setCreatingProject(true);
    setError("");
    try {
      const created = await createProject(workspace.id, newProjectName.trim());
      setNewProjectName("");
      setProjects((prev) => [created, ...prev]);
      setSelectedProjectId(created.id);
      if (externalOnSelectProject) externalOnSelectProject(created.id);
      if (onProjectsReload) await onProjectsReload();
      notify(`Created project '${created.name}'.`, "success");
    } catch (err) {
      setError(err.message || "Could not create project.");
    } finally {
      setCreatingProject(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!selectedProjectId || !isAdmin) return;
    setError("");
    try {
      await deleteProject(selectedProjectId);
      const remaining = projects.filter((p) => p.id !== selectedProjectId);
      setProjects(remaining);
      const nextId = remaining[0]?.id || "";
      setSelectedProjectId(nextId);
      if (externalOnSelectProject) externalOnSelectProject(nextId);
      if (onProjectsReload) await onProjectsReload();
      notify("Project deleted.", "info");
    } catch (err) {
      setError(err.message || "Could not delete project.");
    }
  };

  const handleAddCard = async (columnName, cardTitle) => {
    if (!selectedProjectId) return;
    try {
      const created = await createTask(selectedProjectId, {
        title: cardTitle,
        status: columnName,
      });
      setTasks((prev) => [...prev, created].sort((a, b) => a.position - b.position));
      setLiveAnnouncement(`Added '${created.title}' to ${columnName}.`);
      notify(`Added '${created.title}'.`, "success");
    } catch (err) {
      setError(err.message || "Could not add card.");
      notify(err.message || "Could not add card.", "error");
    }
  };

  const handleDragStart = (event) => {
    const t = tasks.find((item) => item.id === event.active.id);
    setActiveDragTask(t || null);
  };

  const handleDragEnd = async (event) => {
    setActiveDragTask(null);
    const { active, over } = event;
    if (!over) return;

    const dragged = tasks.find((t) => t.id === active.id);
    if (!dragged) return;

    const overId = String(over.id);
    let targetStatus = dragged.status;
    let beforeTaskId = null;

    if (overId.startsWith("col:")) {
      targetStatus = overId.slice(4);
    } else {
      const overTask = tasks.find((t) => t.id === overId);
      if (!overTask) return;
      targetStatus = overTask.status;
      if (overTask.id !== dragged.id) {
        beforeTaskId = overTask.id;
      }
    }

    if (targetStatus === dragged.status && !beforeTaskId) {
      return;
    }

    // Snapshot for rollback on API error
    const previousTasks = tasks;
    const optimisticPos = beforeTaskId
      ? (tasks.find((t) => t.id === beforeTaskId)?.position || dragged.position) - 1
      : dragged.position + 1024;

    setTasks((prev) =>
      prev
        .map((t) =>
          t.id === dragged.id ? { ...t, status: targetStatus, position: optimisticPos } : t
        )
        .sort((a, b) => a.position - b.position)
    );
    setLiveAnnouncement(`Moving '${dragged.title}' to ${targetStatus}.`);

    try {
      const updated = await moveTask(dragged.id, {
        version: dragged.version,
        status: targetStatus,
        ...(beforeTaskId ? { before_task_id: beforeTaskId } : {}),
      });
      setTasks((prev) =>
        prev
          .map((t) => (t.id === updated.id ? updated : t))
          .sort((a, b) => a.position - b.position)
      );
      setLiveAnnouncement(`Moved '${updated.title}' to ${updated.status}.`);
    } catch (err) {
      // Rollback cleanly on error/409
      setTasks(previousTasks);
      const msg = err.message || "Could not move card; reverted position.";
      setError(msg);
      notify(msg, "error");
      setLiveAnnouncement(`Move failed; reverted '${dragged.title}'.`);
    }
  };

  const columns = board?.columns || DEFAULT_COLUMNS;
  const members = board?.members || [];
  const activity = board?.activity || [];

  const allLabels = useMemo(() => {
    const set = new Set();
    tasks.forEach((t) => (t.labels || []).forEach((l) => set.add(l)));
    return Array.from(set).sort();
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (myTasksOnly && t.assignee_id !== currentUser?.id) return false;
      if (filterAssignee !== "all" && t.assignee_id !== filterAssignee) return false;
      if (filterPriority !== "all" && t.priority !== filterPriority) return false;
      if (filterLabel !== "all" && !(t.labels || []).includes(filterLabel)) return false;
      if (filterDue !== "all") {
        const ds = getDueState(t.due_date, t.status);
        if (filterDue === "overdue" && ds !== "overdue") return false;
        if (filterDue === "soon" && ds !== "soon") return false;
        if (filterDue === "scheduled" && !t.due_date) return false;
      }
      if (q) {
        const hay = `${t.title} ${t.description || ""} ${(t.labels || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, myTasksOnly, currentUser?.id, filterAssignee, filterPriority, filterLabel, filterDue, searchQuery]);

  const activeTask = useMemo(
    () => tasks.find((t) => t.id === activeTaskId) || null,
    [tasks, activeTaskId]
  );

  return (
    <div className="board-workspace">
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>
      <Toast message={toast?.message} tone={toast?.tone} onDismiss={() => setToast(null)} />

      {error && (
        <div className="alert-banner alert-error" role="alert">
          {error}
        </div>
      )}

      <section className="panel board-header-panel" aria-label="Project and live board controls">
        <div className="board-project-row">
          <div className="switcher-select-group">
            <label htmlFor="board-project-select" className="field-label">
              Project Board
            </label>
            <select
              id="board-project-select"
              className="select-input"
              value={selectedProjectId}
              onChange={(e) => {
                setSelectedProjectId(e.target.value);
                if (externalOnSelectProject) externalOnSelectProject(e.target.value);
              }}
              disabled={projects.length === 0}
            >
              {projects.length === 0 ? (
                <option value="">No projects yet</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
          </div>

          {isAdmin ? (
            <form onSubmit={handleCreateProject} className="inline-form">
              <label htmlFor="new-project-name" className="sr-only">
                New project name
              </label>
              <input
                id="new-project-name"
                type="text"
                className="text-input"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="New project name"
                minLength={2}
              />
              <Button type="submit" variant="primary" disabled={creatingProject || newProjectName.trim().length < 2}>
                {creatingProject ? "Creating..." : "Create project"}
              </Button>
              {selectedProjectId && (
                <Button variant="danger-outline" size="sm" onClick={handleDeleteProject}>
                  Delete project
                </Button>
              )}
            </form>
          ) : (
            <div className="inline-form">
              <Button variant="ghost" size="sm" disabled title="Admins only">
                New project (Admins only)
              </Button>
            </div>
          )}
        </div>

        {selectedProjectId && (
          <div className="board-toolbar">
            <div className="toolbar-filters">
              <input
                ref={searchInputRef}
                type="search"
                className="text-input search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search cards (press /)"
                aria-label="Search cards"
              />

              <select
                className="select-input"
                value={filterAssignee}
                onChange={(e) => setFilterAssignee(e.target.value)}
                aria-label="Filter by assignee"
              >
                <option value="all">All assignees</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.name}
                  </option>
                ))}
              </select>

              <select
                className="select-input"
                value={filterPriority}
                onChange={(e) => setFilterPriority(e.target.value)}
                aria-label="Filter by priority"
              >
                <option value="all">All priorities</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>

              <select
                className="select-input"
                value={filterLabel}
                onChange={(e) => setFilterLabel(e.target.value)}
                aria-label="Filter by label"
              >
                <option value="all">All labels</option>
                {allLabels.map((lbl) => (
                  <option key={lbl} value={lbl}>
                    {lbl}
                  </option>
                ))}
              </select>

              <select
                className="select-input"
                value={filterDue}
                onChange={(e) => setFilterDue(e.target.value)}
                aria-label="Filter by due date"
              >
                <option value="all">Any due date</option>
                <option value="overdue">Overdue</option>
                <option value="soon">Due in 2 days</option>
                <option value="scheduled">Has due date</option>
              </select>

              <Button
                variant={myTasksOnly ? "teal" : "ghost"}
                size="sm"
                onClick={() => setMyTasksOnly((prev) => !prev)}
                aria-pressed={myTasksOnly}
              >
                My tasks
              </Button>
            </div>

            <div className="toolbar-right">
              <div className="view-switch" role="group" aria-label="Switch board view">
                {["board", "list", "calendar"].map((mode) => (
                  <Button
                    key={mode}
                    size="sm"
                    variant={viewMode === mode ? "violet" : "ghost"}
                    onClick={() => setViewMode(mode)}
                  >
                    {mode.charAt(0).toUpperCase() + mode.slice(1)}
                  </Button>
                ))}
              </div>

              <div className="presence-group" aria-label="Live viewers">
                {presence.map((p) => (
                  <Avatar key={p.user_id} name={p.name} src={p.avatar_url} size="sm" />
                ))}
                <Chip tone={connectionState === "connected" ? "green" : "amber"}>
                  {connectionState === "connected" ? "Connected" : "Reconnecting"}
                </Chip>
              </div>

              <Button
                size="sm"
                variant="ghost"
                aria-label="Keyboard shortcuts help"
                onClick={() => setHelpOpen(true)}
              >
                ?
              </Button>
            </div>
          </div>
        )}
      </section>

      {loadingBoard ? (
        <section className="panel">
          <Skeleton lines={5} />
        </section>
      ) : !selectedProjectId ? (
        <section className="panel">
          <EmptyState
            title="No project boards in this workspace yet"
            description={
              isAdmin
                ? "Create a project board above or save a confirmed brief from BriefReady."
                : "Ask a workspace admin to create a project board."
            }
          />
        </section>
      ) : (
        <>
          {board?.project?.has_brief && (
            <TaskSuggestionsPanel
              project={board.project}
              members={members}
              isAdmin={isAdmin}
              onBoardChanged={loadBoard}
              onNotify={notify}
            />
          )}
          {viewMode === "board" ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="kanban-board-scroll" role="region" aria-label="Kanban columns">
            {columns.map((col) => {
              const colTasks = filteredTasks
                .filter((t) => t.status === col)
                .sort((a, b) => a.position - b.position);
              return (
                <KanbanColumn
                  key={col}
                  columnName={col}
                  tasks={colTasks}
                  collapsed={Boolean(collapsedCols[col])}
                  onToggleCollapse={() =>
                    setCollapsedCols((prev) => ({ ...prev, [col]: !prev[col] }))
                  }
                  onOpenTask={(t) => setActiveTaskId(t.id)}
                  onAddCard={handleAddCard}
                  quickAddOpen={quickAddColumn === col}
                  setQuickAddOpen={setQuickAddColumn}
                />
              );
            })}
          </div>
          <DragOverlay>
            {activeDragTask ? (
              <div className="kanban-card kanban-card-overlay">
                <strong>{activeDragTask.title}</strong>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      ) : viewMode === "list" ? (
        <section className="panel" aria-label="List view of tasks">
          {filteredTasks.length === 0 ? (
            <EmptyState title="No cards match these filters" />
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Column</th>
                    <th>Priority</th>
                    <th>Assignee</th>
                    <th>Due date</th>
                    <th>Weight</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTasks.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => setActiveTaskId(t.id)}
                        >
                          {t.title}
                        </button>
                      </td>
                      <td>{t.status}</td>
                      <td>{t.priority}</td>
                      <td>{t.assignee_name || "Unassigned"}</td>
                      <td>{t.due_date ? new Date(t.due_date).toLocaleDateString() : "—"}</td>
                      <td>{t.weight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="panel" aria-label="Calendar due-date view">
          {filteredTasks.filter((t) => t.due_date).length === 0 ? (
            <EmptyState
              title="No due dates scheduled"
              description="Open any card to assign a due date and see it here."
            />
          ) : (
            <div className="calendar-grid">
              {filteredTasks
                .filter((t) => t.due_date)
                .sort((a, b) => new Date(a.due_date) - new Date(b.due_date))
                .map((t) => {
                  const ds = getDueState(t.due_date, t.status);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`calendar-card due-border-${ds || "normal"}`}
                      onClick={() => setActiveTaskId(t.id)}
                    >
                      <span className={`due-chip due-${ds || "normal"}`}>
                        {new Date(t.due_date).toLocaleDateString()}
                      </span>
                      <strong>{t.title}</strong>
                      <span className="muted-note">{t.status}</span>
                    </button>
                  );
                })}
            </div>
          )}
        </section>
      )}
        </>
      )}

      <CardDetailModal
        task={activeTask}
        columns={columns}
        members={members}
        activity={activity}
        currentUser={currentUser}
        isAdmin={isAdmin}
        onClose={() => setActiveTaskId(null)}
        onTaskUpdated={(updated) => {
          setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        }}
        onTaskDeleted={(deletedId) => {
          setTasks((prev) => prev.filter((t) => t.id !== deletedId));
        }}
        onNotify={notify}
      />

      <Modal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        title="Keyboard shortcuts"
        labelledBy="shortcuts-modal-title"
      >
        <ul className="shortcuts-list">
          <li>
            <kbd>N</kbd> — Add a new card in Backlog
          </li>
          <li>
            <kbd>/</kbd> — Focus card search box
          </li>
          <li>
            <kbd>Esc</kbd> — Close open dialog
          </li>
          <li>
            <kbd>Space</kbd> + <kbd>Arrow keys</kbd> — Reorder or drag cards with keyboard
          </li>
        </ul>
      </Modal>
    </div>
  );
}
