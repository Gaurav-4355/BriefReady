import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import BoardWorkspace from "../../src/components/BoardWorkspace.jsx";
import { ThemeToggle } from "../../src/components/ui/UiPrimitives.jsx";

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

function makeSampleBoard(role = "admin") {
  return {
    project: {
      id: "p-1",
      workspace_id: "ws-1",
      name: "Client Portal",
      description: "Scope board",
      consent_stored_text: true,
      has_brief: true,
      brief_snapshot: null,
      my_role: role,
    },
    columns: ["Backlog", "To Do", "In Progress", "Review", "Done", "Waiting for client"],
    members: [
      { user_id: "u-1", name: "Alice Admin", email: "alice@example.com", skills: ["React"] },
      { user_id: "u-2", name: "Bob Dev", email: "bob@example.com", skills: ["Python"] },
    ],
    tasks: [
      {
        id: "t-1",
        project_id: "p-1",
        title: "Build hero section",
        description: "Match teal branding",
        status: "Backlog",
        position: 1024,
        assignee_id: "u-1",
        assignee_name: "Alice Admin",
        created_by: "u-1",
        priority: "high",
        due_date: "2026-12-20T12:00:00Z",
        labels: ["frontend"],
        weight: 3,
        source_point_id: "pt-1",
        source_quote: "5-page marketing website",
        version: 1,
        checklist_items: [{ id: "cl-1", task_id: "t-1", text: "Header", done: true, position: 1024 }],
        comments: [],
        time_entries: [],
        total_minutes: 30,
      },
      {
        id: "t-2",
        project_id: "p-1",
        title: "Configure database",
        description: "Postgres pool",
        status: "In Progress",
        position: 1024,
        assignee_id: "u-2",
        assignee_name: "Bob Dev",
        created_by: "u-1",
        priority: "low",
        due_date: null,
        labels: ["backend"],
        weight: 2,
        source_point_id: null,
        source_quote: null,
        version: 1,
        checklist_items: [],
        comments: [],
        time_entries: [],
        total_minutes: 0,
      },
    ],
    activity: [],
    presence: [],
    server_time: "2026-12-13T10:00:00Z",
  };
}

function setupBoardFetch({ role = "admin", failMove = false } = {}) {
  const board = makeSampleBoard(role);
  const spy = vi.fn((url, opts = {}) => {
    const target = String(url);
    const method = (opts.method || "GET").toUpperCase();
    if (target.endsWith("/projects") && method === "GET") {
      return jsonResponse([{ id: "p-1", workspace_id: "ws-1", name: "Client Portal" }]);
    }
    if (target.includes("/api/projects/p-1") && !target.includes("/changes") && !target.includes("/tasks")) {
      return jsonResponse(board);
    }
    if (target.includes("/changes")) {
      return jsonResponse({ tasks: [], activity: [], presence: [], server_time: "2026-12-13T10:01:00Z" });
    }
    if (target.includes("/move")) {
      if (failMove) {
        return jsonResponse({ detail: "Concurrent move conflict" }, 409);
      }
      return jsonResponse({ ...board.tasks[0], status: "In Progress", version: 2 });
    }
    return jsonResponse({});
  });
  globalThis.fetch = spy;
  return spy;
}

describe("Task 4 Trello Board UI & Design System", () => {
  it("filters cards by search, priority, My tasks, and switches Board/List/Calendar views", async () => {
    setupBoardFetch({ role: "admin" });

    render(
      <BoardWorkspace
        workspace={{ id: "ws-1", name: "Studio", my_role: "admin" }}
        currentUser={{ id: "u-1", name: "Alice Admin" }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Build hero section")).toBeInTheDocument();
      expect(screen.getByText("Configure database")).toBeInTheDocument();
    });

    // Waiting for client column is rendered distinctly
    expect(screen.getByText("Blocked until client confirms")).toBeInTheDocument();

    // Filter by "My tasks" -> only Alice's card remains
    fireEvent.click(screen.getByRole("button", { name: "My tasks" }));
    expect(screen.getByText("Build hero section")).toBeInTheDocument();
    expect(screen.queryByText("Configure database")).toBeNull();

    // Reset My tasks and switch to List view then Calendar view
    fireEvent.click(screen.getByRole("button", { name: "My tasks" }));
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.getByRole("table")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Calendar" }));
    expect(screen.getByLabelText("Calendar due-date view")).toBeInTheDocument();
    expect(screen.getByText("Build hero section")).toBeInTheDocument();
  });

  it("hides admin project creation from members and disables weight input in modal", async () => {
    setupBoardFetch({ role: "member" });

    render(
      <BoardWorkspace
        workspace={{ id: "ws-1", name: "Studio", my_role: "member" }}
        currentUser={{ id: "u-1", name: "Alice Admin" }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Build hero section")).toBeInTheDocument();
    });

    expect(screen.queryByPlaceholderText("New project name")).toBeNull();

    // Open card modal and verify confirmed brief quote & disabled weight
    fireEvent.click(screen.getByRole("button", { name: "Build hero section" }));
    expect(screen.getByText(/From the confirmed brief:/i)).toBeInTheDocument();
    expect(screen.getByText(/5-page marketing website/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Weight/i)).toBeDisabled();
  });

  it("surfaces error message and preserves column state if moving a card fails with 409", async () => {
    setupBoardFetch({ role: "admin", failMove: true });

    render(
      <BoardWorkspace
        workspace={{ id: "ws-1", name: "Studio", my_role: "admin" }}
        currentUser={{ id: "u-1", name: "Alice Admin" }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Build hero section")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Build hero section" }));
    const statusSelect = screen.getByLabelText("Column");
    fireEvent.change(statusSelect, { target: { value: "In Progress" } });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Concurrent move conflict/i);
    });
    expect(statusSelect.value).toBe("Backlog");
  });

  it("toggles light and dark theme attribute cleanly", () => {
    render(<ThemeToggle />);
    const btn = screen.getByRole("button", { name: /Switch to dark theme/i });
    fireEvent.click(btn);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: /Switch to light theme/i }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });
});
