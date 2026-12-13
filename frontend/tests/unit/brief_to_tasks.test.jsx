import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import BriefSaveModal from "../../src/components/BriefSaveModal.jsx";
import TaskSuggestionsPanel from "../../src/components/TaskSuggestionsPanel.jsx";

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

describe("Task 5 Brief -> Tasks & Admin Approval UI", () => {
  it("requires explicit consent checkbox before saving brief to workspace", async () => {
    const onSaved = vi.fn();
    const fetchSpy = vi.fn((url, opts = {}) => {
      if (String(url).endsWith("/api/workspaces")) {
        return jsonResponse([{ id: "ws-1", name: "Studio", my_role: "admin" }]);
      }
      if (String(url).includes("/projects/from-brief")) {
        return jsonResponse({ id: "proj-1", workspace_id: "ws-1", name: "Client Project Brief" }, 201);
      }
      if (String(url).includes("/task-suggestions/generate")) {
        return jsonResponse({ suggestions: [] }, 201);
      }
      return jsonResponse({});
    });
    globalThis.fetch = fetchSpy;

    render(
      <BriefSaveModal
        open={true}
        onClose={() => {}}
        requestText="Build a 5-page React website."
        clientAnswersText=""
        analysis={{ points: [], questions: [], brief: [] }}
        onSaved={onSaved}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/This saves your request and brief on our server/i)).toBeInTheDocument();
    });

    const saveBtn = screen.getByRole("button", { name: "Save to workspace" });
    expect(saveBtn).toBeDisabled();

    fireEvent.click(
      screen.getByRole("checkbox", { name: /This saves your request and brief on our server/i })
    );
    expect(saveBtn).toBeEnabled();

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
  });

  it("lets admins edit and approve task suggestions while hiding approve buttons from members", async () => {
    const suggestions = [
      {
        id: "sug-1",
        title: "Build React pages",
        description: "Verified feature",
        status: "To Do",
        priority: "high",
        weight: 3,
        assignee_id: null,
        source_point_id: "pt-1",
        source_quote: "5-page React website",
        suggested_assignee_id: "u-bob",
        suggested_assignee_name: "Bob React",
        suggestion_reason: "skill match: React; 0 open tasks",
      },
    ];

    const fetchSpy = vi.fn((url, opts = {}) => {
      const target = String(url);
      if (target.endsWith("/task-suggestions")) {
        return jsonResponse({ my_role: "admin", suggestions });
      }
      if (target.endsWith("/approve")) {
        return jsonResponse({ approved_ids: ["sug-1"], rejected_ids: [] });
      }
      return jsonResponse({});
    });
    globalThis.fetch = fetchSpy;

    const { rerender } = render(
      <TaskSuggestionsPanel
        project={{ id: "proj-1", has_brief: true }}
        members={[{ user_id: "u-bob", name: "Bob React" }]}
        isAdmin={false}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Admin approval required/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Approve selected" })).toBeNull();

    rerender(
      <TaskSuggestionsPanel
        project={{ id: "proj-1", has_brief: true }}
        members={[{ user_id: "u-bob", name: "Bob React" }]}
        isAdmin={true}
        onBoardChanged={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Approve selected" })).toBeInTheDocument();
    });
    expect(screen.getByText(/skill match: React/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Use hint" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve selected" }));

    await waitFor(() => {
      const approveCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith("/approve"));
      expect(approveCall).toBeTruthy();
      const body = JSON.parse(approveCall[1].body);
      expect(body.approvals[0].assignee_id).toBe("u-bob");
      expect(body.approvals[0].approve).toBe(true);
    });
  });
});
