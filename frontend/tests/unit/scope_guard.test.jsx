import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ScopeGuardTab from "../../src/components/ScopeGuardTab.jsx";

describe("ScopeGuardTab", () => {
  it("validates short change request and renders classified items with reply draft", async () => {
    const onRun = vi.fn().mockResolvedValue(undefined);
    render(
      <ScopeGuardTab
        scopeResult={null}
        loading={false}
        onRunScopeCheck={onRun}
        onCopySuccess={() => {}}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Check against brief/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/at least 5 characters/i);
    expect(onRun).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Later client message/i), {
      target: { value: "Add Stripe billing and move launch to May 5." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Check against brief/i }));
    expect(onRun).toHaveBeenCalledWith("Add Stripe billing and move launch to May 5.");
  });

  it("displays both quotes for a conflict and the polite reply draft", () => {
    render(
      <ScopeGuardTab
        scopeResult={{
          items: [
            {
              id: "sc1",
              item: "Move launch to May 5",
              classification: "Conflicts with a confirmed item",
              new_quote: "move launch to May 5",
              brief_quote: "Launch deadline is May 20",
              brief_field: "Deadline",
              reason: "Contradicts confirmed May 20 date.",
            },
          ],
          reply_draft: "Hi! Needs a quick decision:\n- Move launch to May 5",
          warnings: [],
        }}
        loading={false}
        onRunScopeCheck={() => {}}
        onCopySuccess={() => {}}
      />
    );

    expect(screen.getByText("Conflicts with a confirmed item")).toBeInTheDocument();
    expect(screen.getAllByText(/move launch to May 5/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Launch deadline is May 20/i)).toBeInTheDocument();
    expect(screen.getByText(/Needs a quick decision:/i)).toBeInTheDocument();
  });
});
