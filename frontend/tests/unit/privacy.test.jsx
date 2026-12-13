import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PrivacyPanel from "../../src/components/PrivacyPanel.jsx";
import { AuthProvider } from "../../src/context/AuthContext.jsx";

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

describe("Task 7 Privacy Panel (Export & Cascade Delete)", () => {
  it("explains anonymous vs workspace storage, exports user data, and requires DELETE confirmation", async () => {
    const onDeleted = vi.fn();
    const fetchSpy = vi.fn((url, opts = {}) => {
      const target = String(url);
      if (target.endsWith("/health")) {
        return jsonResponse({ status: "ok", db: "ok", google_client_id: "", demo_login: false });
      }
      if (target.endsWith("/api/auth/me")) {
        return jsonResponse({
          user: { id: "u-1", email: "u@example.com", name: "User One", skills: [] },
          csrf_token: "csrf-priv",
        });
      }
      if (target.endsWith("/api/users/me/export")) {
        return jsonResponse({
          user: { email: "u@example.com" },
          memberships: [],
          tasks: [],
          comments: [],
          time_entries: [],
        });
      }
      if (target.endsWith("/api/users/me") && opts.method === "DELETE") {
        return jsonResponse({ status: "account_deleted" });
      }
      return jsonResponse({});
    });
    globalThis.fetch = fetchSpy;

    render(
      <AuthProvider>
        <PrivacyPanel onDeleted={onDeleted} />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Export my data" })).toBeInTheDocument();
    });

    expect(screen.getByText(/Nothing is stored on the server/i)).toBeInTheDocument();
    expect(screen.getByText(/temporary database that resets/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Export my data" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Exported data preview")).toBeInTheDocument();
    });

    const deleteBtn = screen.getByRole("button", { name: "Delete my account and data" });
    expect(deleteBtn).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('Type "DELETE" to confirm'), {
      target: { value: "DELETE" },
    });
    expect(deleteBtn).toBeEnabled();

    fireEvent.click(deleteBtn);
    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });
  });
});
