import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import GoogleSignInButton from "../../src/components/GoogleSignInButton.jsx";
import ProtectedRoute from "../../src/components/ProtectedRoute.jsx";
import UserMenu from "../../src/components/UserMenu.jsx";
import { AuthProvider } from "../../src/context/AuthContext.jsx";

function mockFetchSequence(configBody, meStatus = 401, meBody = { detail: "Unauthorized" }) {
  globalThis.fetch = vi.fn((url, options = {}) => {
    const target = String(url);
    if (target.endsWith("/api/auth/config")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => configBody,
      });
    }
    if (target.endsWith("/health")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          status: "ok",
          db: "ok",
          google_client_id: configBody.google_client_id || "",
          demo_login: Boolean(configBody.demo_login_enabled),
        }),
      });
    }
    if (target.endsWith("/api/auth/setup-status")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          client_id_configured: Boolean(configBody.google_client_id),
          backend_reachable: true,
          database_reachable: true,
          cookie_echoed: true,
        }),
      });
    }
    if (target.endsWith("/api/auth/me")) {
      return Promise.resolve({
        ok: meStatus === 200,
        status: meStatus,
        json: async () => meBody,
      });
    }
    if (target.endsWith("/api/auth/demo")) {
      const parsed = options.body ? JSON.parse(options.body) : { role: "admin" };
      const role = parsed.role === "member" ? "member" : "admin";
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          user: {
            id: role === "admin" ? "u-demo-admin" : "u-demo-member",
            email: role === "admin" ? "demo@briefready.local" : "demo-member@briefready.local",
            name: role === "admin" ? "Demo Admin (DEMO)" : "Demo Member (DEMO)",
            is_demo: true,
            demo_role: role,
          },
          csrf_token: `csrf-${role}`,
        }),
      });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
  });
}

describe("Task 1 & Auth Diagnostics UI", () => {
  it("blocks protected content when signed out and shows clean Demo Admin / Member flow without broken warnings", async () => {
    mockFetchSequence({
      google_client_id: "",
      demo_login_enabled: true,
      workspace_enabled: true,
      debug_setup: false,
    });

    render(
      <AuthProvider>
        <ProtectedRoute>
          <div>Secret Workspace</div>
        </ProtectedRoute>
      </AuthProvider>
    );

    await waitFor(() =>
      expect(screen.getByText(/Sign in to open Workspaces & Boards/i)).toBeInTheDocument()
    );
    expect(screen.getByText(/Demo workspace:/i)).toBeInTheDocument();
    expect(screen.getByText(/sample data, resets on restart\./i)).toBeInTheDocument();
    expect(screen.queryByText(/unconfigured/i)).toBeNull();
    expect(screen.queryByText(/not configured on server/i)).toBeNull();
    expect(screen.queryByText(/Setup status/i)).toBeNull();
    expect(screen.queryByText("Secret Workspace")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Demo as Member" }));
    await waitFor(() => expect(screen.getByText("Secret Workspace")).toBeInTheDocument());
  });

  it("renders UserMenu with DEMO pill, role badge, Switch demo role button, and triggers logout", async () => {
    mockFetchSequence(
      { google_client_id: "", demo_login_enabled: true, workspace_enabled: true },
      200,
      {
        user: {
          id: "u1",
          email: "demo@briefready.local",
          name: "Demo Admin (DEMO)",
          is_demo: true,
          demo_role: "admin",
        },
        csrf_token: "csrf-123",
      }
    );

    render(
      <AuthProvider>
        <UserMenu onOpenWorkspace={() => {}} />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText("Demo Admin (DEMO)")).toBeInTheDocument());
    expect(screen.getByText("Admin")).toBeInTheDocument();
    expect(screen.getByText("DEMO")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Switch demo role \(Member\)/i }));
    await waitFor(() => expect(screen.getByText("Demo Member (DEMO)")).toBeInTheDocument());
    expect(screen.getByText("Member")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/auth\/logout$/),
        expect.objectContaining({ method: "POST", credentials: "include" })
      )
    );
  });

  it("shows clear message when Google script fails to load", async () => {
    mockFetchSequence({
      google_client_id: "real-cid.apps.googleusercontent.com",
      demo_login_enabled: false,
      workspace_enabled: true,
    });

    render(
      <AuthProvider>
        <GoogleSignInButton showUnconfiguredHint />
      </AuthProvider>
    );

    await waitFor(() => {
      const script = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      expect(script).toBeTruthy();
      fireEvent.error(script);
    });

    await waitFor(() => {
      expect(
        screen.getByText(/Google sign-in could not load, check your network or ad-blocker/i)
      ).toBeInTheDocument();
    });
  });
});
