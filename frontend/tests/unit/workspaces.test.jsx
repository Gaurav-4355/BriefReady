import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import InviteAcceptPage from "../../src/components/InviteAcceptPage.jsx";
import WorkspaceShell from "../../src/components/WorkspaceShell.jsx";
import { AuthProvider } from "../../src/context/AuthContext.jsx";

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

function setupWorkspaceMocks({ role = "admin" } = {}) {
  const fetchSpy = vi.fn((url, options = {}) => {
    const target = String(url);
    const method = (options.method || "GET").toUpperCase();

    if (target.endsWith("/health")) {
      return jsonResponse({ status: "ok", google_client_id: "", demo_login: false });
    }
    if (target.endsWith("/api/auth/me")) {
      return jsonResponse({
        user: {
          id: "u-1",
          email: "alice@example.com",
          name: "Alice Admin",
          skills: ["React"],
          is_demo: false,
        },
        csrf_token: "csrf-test-token",
      });
    }
    if (target.endsWith("/api/workspaces") && method === "GET") {
      return jsonResponse([
        {
          id: "ws-1",
          name: "Studio Alpha",
          created_by: "u-1",
          my_role: role,
          member_count: 2,
          is_demo: false,
        },
      ]);
    }
    if (target.endsWith("/api/workspaces") && method === "POST") {
      const parsed = JSON.parse(options.body);
      return jsonResponse({
        id: "ws-2",
        name: parsed.name,
        created_by: "u-1",
        my_role: "admin",
        member_count: 1,
        is_demo: false,
      });
    }
    if (target.endsWith("/projects") && method === "GET") {
      return jsonResponse([]);
    }
    if (target.includes("/members") && method === "GET") {
      return jsonResponse([
        {
          user_id: "u-1",
          email: "alice@example.com",
          name: "Alice Admin",
          role,
          skills: ["React"],
          joined_at: "2026-01-01T00:00:00Z",
        },
      ]);
    }
    if (target.includes("/invites") && method === "GET") {
      return jsonResponse([]);
    }
    if (target.includes("/invites") && method === "POST") {
      const parsed = JSON.parse(options.body);
      return jsonResponse({
        id: "inv-1",
        workspace_id: "ws-1",
        email: parsed.email,
        role: parsed.role,
        expires_at: "2026-02-01T00:00:00Z",
        accepted_at: null,
        invite_token: "raw-secret-token-123",
      });
    }
    if (target.endsWith("/api/users/me/skills") && method === "PATCH") {
      const parsed = JSON.parse(options.body);
      return jsonResponse({ skills: parsed.skills });
    }
    if (target.endsWith("/api/invites/accept") && method === "POST") {
      return jsonResponse({
        id: "ws-1",
        name: "Studio Alpha",
        created_by: "u-owner",
        my_role: "member",
        member_count: 2,
        is_demo: false,
      });
    }
    return jsonResponse({});
  });

  globalThis.fetch = fetchSpy;
  return fetchSpy;
}

describe("Task 2 Workspaces & RBAC UI", () => {
  it("shows admin controls to admins and lets user update self-declared skills", async () => {
    const fetchSpy = setupWorkspaceMocks({ role: "admin" });

    render(
      <AuthProvider>
        <WorkspaceShell initialTab="members" />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Studio Alpha" })).toBeInTheDocument();
      expect(screen.getByLabelText("Remove skill React")).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Delete workspace" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Invites" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Task suggestions" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Workspace settings" })).toBeInTheDocument();
    expect(screen.getByText(/What can I do as Admin/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Invite teammate/i })).toBeInTheDocument();

    const skillInput = screen.getByPlaceholderText(/e\.g\. React/i);
    fireEvent.change(skillInput, { target: { value: "FastAPI" } });
    fireEvent.submit(skillInput.closest("form"));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, opts]) =>
          String(url).endsWith("/api/users/me/skills") && opts?.method === "PATCH"
      );
      expect(patchCall).toBeTruthy();
      expect(JSON.parse(patchCall[1].body)).toEqual({ skills: ["React", "FastAPI"] });
    });

    const inviteEmail = screen.getByPlaceholderText("teammate@example.com");
    fireEvent.change(inviteEmail, { target: { value: "bob@example.com" } });
    fireEvent.submit(inviteEmail.closest("form"));

    await waitFor(() => {
      expect(screen.getByLabelText("Created invite link")).toBeInTheDocument();
    });
  });

  it("hides admin-only controls from regular workspace members", async () => {
    setupWorkspaceMocks({ role: "member" });

    render(
      <AuthProvider>
        <WorkspaceShell initialTab="members" />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Studio Alpha" })).toBeInTheDocument();
      expect(screen.getByLabelText("Remove skill React")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: "Delete workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
    expect(screen.queryByRole("heading", { name: /Invite teammate/i })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Invites" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Task suggestions" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Workspace settings" })).toBeNull();
    expect(screen.getByRole("tab", { name: "My tasks" })).toBeInTheDocument();
    expect(screen.getByText(/What can I do as Member/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("reads invite token from URL fragment and calls /api/invites/accept", async () => {
    setupWorkspaceMocks({ role: "member" });
    window.location.hash = "#tok-abc-123456";
    const onAccepted = vi.fn();

    render(
      <AuthProvider>
        <InviteAcceptPage onAccepted={onAccepted} />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue("tok-abc-123456")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Accept invite" }));

    await waitFor(() => {
      expect(onAccepted).toHaveBeenCalledTimes(1);
    });
    window.location.hash = "";
  });
});
