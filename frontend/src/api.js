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
export function fetchMe() {
  return apiRequest("/api/auth/me", { method: "GET" });
}

export function loginWithGoogle(credential) {
  return apiRequest("/api/auth/google", {
    method: "POST",
    body: JSON.stringify({ credential }),
  });
}

export function loginDemo() {
  return apiRequest("/api/auth/demo", { method: "POST" });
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
