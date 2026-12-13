/**
 * API client for BriefReady backend (supports both anonymous and cookie-authenticated requests).
 */

const DEFAULT_LOCAL_API =
  typeof window !== "undefined" &&
    (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")
    ? `http://${window.location.hostname}:8000`
    : "";

export const API_URL = (import.meta.env.VITE_API_URL || DEFAULT_LOCAL_API).replace(/\/+$/, "");

let inMemoryCsrfToken = "";

export function setCsrfToken(token) {
  inMemoryCsrfToken = token || "";
}

export function getCsrfToken() {
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)br_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

export async function apiRequest(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const csrf = getCsrfToken();
    if (csrf && !headers["X-CSRF-Token"]) {
      headers["X-CSRF-Token"] = csrf;
    }
  }

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      method,
      headers,
      credentials: "include",
    });
  } catch {
    throw new Error(
      `Could not reach the BriefReady server${API_URL ? ` at ${API_URL}` : ""}.`
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new Error("Rate limit reached. Please wait a moment and try again.");
    }
    const detail =
      Array.isArray(data?.detail) && data.detail[0]?.msg
        ? data.detail[0].msg
        : typeof data?.detail === "string"
          ? data.detail
          : `Request failed with status ${response.status}.`;
    const err = new Error(detail);
    err.status = response.status;
    throw err;
  }

  return data;
}

export function checkHealth() {
  return apiRequest("/health", { method: "GET" });
}

export function analyzeRequest(requestText) {
  return apiRequest("/api/analyze", {
    method: "POST",
    body: JSON.stringify({ request_text: requestText }),
  });
}

export function recheckRequest(requestText, clientAnswersText, previousPoints) {
  return apiRequest("/api/recheck", {
    method: "POST",
    body: JSON.stringify({
      request_text: requestText,
      client_answers_text: clientAnswersText,
      previous_points: previousPoints,
    }),
  });
}

export function checkScopeChange(
  changeRequestText,
  requestText,
  clientAnswersText,
  confirmedBrief
) {
  return apiRequest("/api/scope-check", {
    method: "POST",
    body: JSON.stringify({
      change_request_text: changeRequestText,
      request_text: requestText,
      client_answers_text: clientAnswersText || "",
      confirmed_brief: confirmedBrief || [],
    }),
  });
}

// Auth endpoints
export function fetchAuthConfig() {
  return apiRequest("/api/auth/config", { method: "GET" });
}

export function fetchSetupStatus() {
  return apiRequest("/api/auth/setup-status", { method: "GET" });
}

export function fetchMe() {
  return apiRequest("/api/auth/me", { method: "GET" });
}

export function loginWithGoogle(credential) {
  return apiRequest("/api/auth/google", {
    method: "POST",
    body: JSON.stringify({ credential }),
  });
}

export function loginDemo(role = "admin") {
  return apiRequest("/api/auth/demo", {
    method: "POST",
    body: JSON.stringify({ role }),
  });
}

export function logout() {
  return apiRequest("/api/auth/logout", { method: "POST" });
}

export function logoutAll() {
  return apiRequest("/api/auth/logout-all", { method: "POST" });
}

// Workspace & RBAC endpoints
export function listWorkspaces() {
  return apiRequest("/api/workspaces", { method: "GET" });
}

export function createWorkspace(name) {
  return apiRequest("/api/workspaces", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function renameWorkspace(workspaceId, name) {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export function deleteWorkspace(workspaceId) {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: "DELETE",
  });
}

export function listMembers(workspaceId) {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/members`, {
    method: "GET",
  });
}

export function updateMemberRole(workspaceId, memberUserId, role) {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberUserId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }
  );
}

export function removeMember(workspaceId, memberUserId) {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberUserId)}`,
    {
      method: "DELETE",
    }
  );
}

export function leaveWorkspace(workspaceId) {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/leave`, {
    method: "POST",
  });
}

export function listInvites(workspaceId) {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
    method: "GET",
  });
}

export function createInvite(workspaceId, email, role = "member") {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
    method: "POST",
    body: JSON.stringify({ email, role }),
  });
}

export function acceptInvite(token) {
  return apiRequest("/api/invites/accept", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export function updateMySkills(skills) {
  return apiRequest("/api/users/me/skills", {
    method: "PATCH",
    body: JSON.stringify({ skills }),
  });
}

// Kanban & Real-time endpoints
export function listProjects(workspaceId) {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/projects`, {
    method: "GET",
  });
}

export function createProject(workspaceId, name, description = "") {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/projects`, {
    method: "POST",
    body: JSON.stringify({ name, description }),
  });
}

export function getProjectBoard(projectId, includeArchived = false) {
  const qs = includeArchived ? "?include_archived=true" : "";
  return apiRequest(`/api/projects/${encodeURIComponent(projectId)}${qs}`, {
    method: "GET",
  });
}

export function deleteProject(projectId) {
  return apiRequest(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: "DELETE",
  });
}

export function createTask(projectId, payload) {
  return apiRequest(`/api/projects/${encodeURIComponent(projectId)}/tasks`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateTask(taskId, payload) {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function moveTask(taskId, payload) {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/move`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function assignTask(taskId, version, assigneeId) {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/assign`, {
    method: "POST",
    body: JSON.stringify({ version, assignee_id: assigneeId || null }),
  });
}

export function deleteTask(taskId) {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
}

export function addTaskChecklist(taskId, text) {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/checklist`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

export function updateChecklistItem(itemId, payload) {
  return apiRequest(`/api/checklist-items/${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteChecklistItem(itemId) {
  return apiRequest(`/api/checklist-items/${encodeURIComponent(itemId)}`, {
    method: "DELETE",
  });
}

export function addTaskComment(taskId, body) {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/comments`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

export function startTaskTimer(taskId, note = "") {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/time-entries/start`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export function stopTaskTimer(entryId) {
  return apiRequest(`/api/time-entries/${encodeURIComponent(entryId)}/stop`, {
    method: "POST",
  });
}

export function logManualTaskTime(taskId, payload) {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/time-entries/manual`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function pollProjectChanges(projectId, since = null) {
  const qs = since ? `?since=${encodeURIComponent(since)}` : "";
  return apiRequest(`/api/projects/${encodeURIComponent(projectId)}/changes${qs}`, {
    method: "GET",
  });
}

export function buildProjectWebSocketUrl(projectId) {
  const wsEnv = (import.meta.env.VITE_WS_URL || "").replace(/\/+$/, "");
  if (wsEnv) {
    return `${wsEnv}/ws/projects/${encodeURIComponent(projectId)}`;
  }
  const base = API_URL || (typeof window !== "undefined" ? window.location.origin : "");
  if (!base) return "";
  const wsBase = base.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
  return `${wsBase}/ws/projects/${encodeURIComponent(projectId)}`;
}

// Brief -> Tasks & Admin approval endpoints
export function saveBriefToWorkspace(workspaceId, payload) {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/from-brief`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function listTaskSuggestions(projectId) {
  return apiRequest(`/api/projects/${encodeURIComponent(projectId)}/task-suggestions`, {
    method: "GET",
  });
}

export function generateTaskSuggestions(projectId, useAi = true) {
  return apiRequest(
    `/api/projects/${encodeURIComponent(projectId)}/task-suggestions/generate?use_ai=${
      useAi ? "true" : "false"
    }`,
    {
      method: "POST",
    }
  );
}

export function approveTaskSuggestions(projectId, approvals) {
  return apiRequest(`/api/projects/${encodeURIComponent(projectId)}/task-suggestions/approve`, {
    method: "POST",
    body: JSON.stringify({ approvals }),
  });
}

export function recheckWaitingCards(projectId, clientAnswersText, points = []) {
  return apiRequest(`/api/projects/${encodeURIComponent(projectId)}/recheck-waiting`, {
    method: "POST",
    body: JSON.stringify({ client_answers_text: clientAnswersText, points }),
  });
}

export function approveWaitingConversion(taskId, payload) {
  return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/approve-conversion`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// Recorded-activity metrics endpoints
function buildMetricsQuery(start, end) {
  const params = new URLSearchParams();
  if (start) params.set("start", start);
  if (end) params.set("end", end);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function fetchWorkspaceMetrics(workspaceId, start = "", end = "") {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/metrics${buildMetricsQuery(start, end)}`,
    { method: "GET" }
  );
}

export function fetchProjectMetrics(projectId, start = "", end = "") {
  return apiRequest(
    `/api/projects/${encodeURIComponent(projectId)}/metrics${buildMetricsQuery(start, end)}`,
    { method: "GET" }
  );
}

export function buildMetricsCsvUrl({ workspaceId, projectId, start = "", end = "" }) {
  const qs = buildMetricsQuery(start, end);
  if (projectId) {
    return `${API_URL}/api/projects/${encodeURIComponent(projectId)}/metrics/csv${qs}`;
  }
  return `${API_URL}/api/workspaces/${encodeURIComponent(workspaceId)}/metrics/csv${qs}`;
}

// Privacy self-serve endpoints
export function exportMyData() {
  return apiRequest("/api/users/me/export", { method: "GET" });
}

export function deleteMyAccount() {
  return apiRequest("/api/users/me", { method: "DELETE" });
}
