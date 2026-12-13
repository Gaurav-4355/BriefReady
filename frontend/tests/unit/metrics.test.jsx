import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import MetricsDashboard from "../../src/components/MetricsDashboard.jsx";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

describe("Task 6 Contribution & Progress Dashboard", () => {
  it("renders recorded metrics, disclaimer text, accessible data tables, and CSV link", async () => {
    const fetchSpy = vi.fn((url) => {
      const target = String(url);
      if (target.endsWith("/projects")) {
        return jsonResponse([{ id: "p-1", name: "Website Build" }]);
      }
      if (target.includes("/metrics")) {
        return jsonResponse({
          scope: "Studio Alpha",
          disclaimer:
            "These numbers come only from recorded activity. Task sizes differ, so this is not a judgement of anyone's performance.",
          visibility: "self",
          team_totals: {
            total_tasks: 4,
            completed_count: 3,
            open_tasks: 1,
            overdue_tasks: 1,
            total_weight: 14,
            done_weight: 9,
            progress_pct: 64.3,
            on_time_rate: 50.0,
            on_time_eligible_count: 2,
            avg_cycle_hours: 33.0,
            time_logged_minutes: 210,
          },
          members_detail: [
            {
              user_id: "u-bob",
              name: "Bob",
              completed_count: 1,
              completed_weight: 3,
              open_tasks: 1,
              time_logged_minutes: 120,
            },
          ],
          completed_over_time: [
            { date: "2026-12-05", completed_count: 1, completed_weight: 3 },
          ],
          burndown: [{ date: "2026-12-05", remaining_weight: 11, done_weight: 3 }],
        });
      }
      return jsonResponse({});
    });
    globalThis.fetch = fetchSpy;

    render(<MetricsDashboard workspace={{ id: "ws-1", name: "Studio Alpha", my_role: "member" }} />);

    await waitFor(() => {
      expect(screen.getByText(/64\.3% done/)).toBeInTheDocument();
    });

    expect(
      screen.getByText(
        /These numbers come only from recorded activity\. Task sizes differ, so this is not a judgement of anyone's performance\./i
      )
    ).toBeInTheDocument();

    expect(screen.getByText("Your detail + team totals", { exact: false })).toBeInTheDocument();
    expect(screen.getByLabelText("Member workload and completion table")).toBeInTheDocument();
    expect(screen.getByLabelText("Member time logged table")).toBeInTheDocument();
    expect(screen.getByLabelText("Completion and burndown table")).toBeInTheDocument();

    const csvLink = screen.getByRole("link", { name: "Export CSV" });
    expect(csvLink.getAttribute("href")).toContain("/api/workspaces/ws-1/metrics/csv");

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-01" } });
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([url]) => String(url).includes("start=2026-12-01"))
      ).toBe(true);
    });
  });

  it("renders friendly empty state when workspace has no recorded tasks", async () => {
    globalThis.fetch = vi.fn((url) => {
      if (String(url).endsWith("/projects")) return jsonResponse([]);
      return jsonResponse({
        scope: "Empty Studio",
        disclaimer:
          "These numbers come only from recorded activity. Task sizes differ, so this is not a judgement of anyone's performance.",
        visibility: "all",
        team_totals: { total_tasks: 0 },
        members_detail: [],
        completed_over_time: [],
        burndown: [],
      });
    });

    render(<MetricsDashboard workspace={{ id: "ws-empty", name: "Empty Studio", my_role: "admin" }} />);

    await waitFor(() => {
      expect(screen.getByText("No recorded task activity yet")).toBeInTheDocument();
    });
  });
});
