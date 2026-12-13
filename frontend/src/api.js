/**
 * API client for BriefReady backend.
 */

const DEFAULT_LOCAL_API =
  typeof window !== "undefined" && window.location.hostname === "127.0.0.1"
    ? "http://127.0.0.1:8000"
    : "http://localhost:8000";

const API_URL = (import.meta.env.VITE_API_URL || DEFAULT_LOCAL_API).replace(/\/+$/, "");

export async function checkHealth() {
  const response = await fetch(`${API_URL}/health`, { method: "GET" });
  if (!response.ok) {
    throw new Error(`Server health check returned ${response.status}`);
  }
  return response.json();
}

async function postJson(path, body) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(
      "Could not reach the BriefReady server. Make sure the backend is running on " + API_URL + "."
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
      throw new Error("Rate limit reached (20 requests/minute). Please wait a moment and try again.");
    }
    const detail =
      Array.isArray(data?.detail) && data.detail[0]?.msg
        ? data.detail[0].msg
        : typeof data?.detail === "string"
          ? data.detail
          : `Request failed with status ${response.status}.`;
    throw new Error(detail);
  }

  return data;
}

export function analyzeRequest(requestText) {
  return postJson("/api/analyze", { request_text: requestText });
}

export function recheckRequest(requestText, clientAnswersText, previousPoints) {
  return postJson("/api/recheck", {
    request_text: requestText,
    client_answers_text: clientAnswersText,
    previous_points: previousPoints,
  });
}

export function checkScopeChange(
  changeRequestText,
  requestText,
  clientAnswersText,
  confirmedBrief
) {
  return postJson("/api/scope-check", {
    change_request_text: changeRequestText,
    request_text: requestText,
    client_answers_text: clientAnswersText || "",
    confirmed_brief: confirmedBrief || [],
  });
}
