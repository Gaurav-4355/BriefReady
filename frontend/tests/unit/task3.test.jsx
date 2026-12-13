import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ReadinessCard from "../../src/components/ReadinessCard.jsx";
import ReviewTab from "../../src/components/ReviewTab.jsx";
import VerificationReport from "../../src/components/VerificationReport.jsx";
import { scanVagueWords } from "../../src/utils/vagueScanner.js";

describe("Task 3 UI and offline scanner", () => {
  it("scans vague words client-side with zero API calls", () => {
    const matches = scanVagueWords("Build a modern, user-friendly website ASAP.");
    expect(matches.map((m) => m.term)).toEqual(["modern", "user-friendly", "asap"]);
  });

  it("renders VerificationReport counters and expandable downgrade details", () => {
    render(
      <VerificationReport
        report={{
          quotes_checked: 3,
          quotes_verified: 1,
          downgraded_to_missing: 2,
          facts_rejected: 1,
          downgraded_items: [
            {
              point_id: "p2",
              point: "Budget is $5,000",
              original_label: "Confirmed",
              reason: "Fact consistency rejected $5,000.",
            },
          ],
        }}
      />
    );

    expect(screen.getByText(/3/)).toBeInTheDocument();
    expect(screen.getByText(/quotes checked/i)).toBeInTheDocument();
    expect(screen.getByText(/facts rejected by consistency check/i)).toBeInTheDocument();
    expect(screen.getByText(/Budget is \$5,000/)).toBeInTheDocument();
  });

  it("renders ReadinessCard score, status, and formula breakdown on toggle", () => {
    render(
      <ReadinessCard
        readiness={{
          score: 82,
          status: "Ready to start",
          formula: "Sum of confirmed field weights...",
          breakdown: [{ label: "Deliverable", points: 20, max_points: 20 }],
        }}
      />
    );

    expect(screen.getByText("82")).toBeInTheDocument();
    expect(screen.getByText("Ready to start")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /How it's scored/i }));
    expect(screen.getByText(/Sum of confirmed field weights/i)).toBeInTheDocument();
  });

  it("renders Needs human review badge and Why this label popover in ReviewTab", () => {
    render(
      <ReviewTab
        points={[
          {
            id: "p1",
            label: "Missing",
            category: "budget",
            point: "Budget is $5,000",
            quote: null,
            source: "request",
            note: "Downgraded",
            unverified: true,
            needs_human_review: true,
            review_reasons: ["Fact consistency rejected $5,000."],
            why_label: "Downgraded from Confirmed to Missing: Fact consistency rejected $5,000.",
          },
        ]}
        vagueTerms={[]}
        warnings={[]}
        verificationReport={null}
        readiness={null}
        features={{
          FEATURE_NEEDS_REVIEW_BADGE: true,
          FEATURE_WHY_LABEL: true,
        }}
      />
    );

    expect(screen.getByText("Needs human review")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Why this label\?/i }));
    expect(screen.getByText(/Downgraded from Confirmed to Missing/i)).toBeInTheDocument();
  });
});
