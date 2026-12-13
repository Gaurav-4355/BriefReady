import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../../src/components/ProtectedRoute.jsx";
import UserMenu from "../../src/components/UserMenu.jsx";
import { AuthProvider } from "../../src/context/AuthContext.jsx";

function mockFetchSequence(healthBody, meStatus = 401, meBody = { detail: "Unauthorized" }) {
  globalThis.fetch = vi.fn((url) => {
    if (String(url).endsWith("/health")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => healthBody,
      });
    }
    if (String(url).endsWith("/api/auth/me")) {
      return Promise.resolve({
        ok: meStatus === 200,
        status: meStatus,
        json: async () => meBody,
      });
    }
    if (String(url).endsWith("/api/auth/demo")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          user: { id: "u-demo", email: "demo@briefready.local", name: "Demo Freelancer (DEMO)", is_demo: true },
          csrf_token: "csrf-demo",
        }),
      });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
  });
}

describe("Task 1 Auth UI", () => {
  it("blocks protected content when signed out and allows demo login when enabled", async () => {
    mockFetchSequence({ status: "ok", google_client_id: "", demo_login: true }, 401);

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
    expect(screen.queryByText("Secret Workspace")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Try demo workspace/i }));
    await waitFor(() => expect(screen.getByText("Secret Workspace")).toBeInTheDocument());
  });

  it("renders UserMenu with DEMO pill and triggers logout", async () => {
    mockFetchSequence(
      { status: "ok", google_client_id: "", demo_login: true },
      200,
      {
        user: { id: "u1", email: "demo@briefready.local", name: "Demo User", is_demo: true },
        csrf_token: "csrf-123",
      }
    );

    render(
      <AuthProvider>
        <UserMenu onOpenWorkspace={() => {}} />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText("Demo User")).toBeInTheDocument());
    expect(screen.getByText("DEMO")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/auth\/logout$/),
        expect.objectContaining({ method: "POST", credentials: "include" })
      )
    );
  });
});
