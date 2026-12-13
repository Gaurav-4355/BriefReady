import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ClientAnswerPage from "../../src/components/ClientAnswerPage.jsx";
import ReviewTab from "../../src/components/ReviewTab.jsx";
import { cleanEmailOrChat } from "../../src/utils/emailCleaner.js";
import {
  decodeQuestionsFragment,
  encodeQuestionsFragment,
} from "../../src/utils/fragmentShare.js";
import {
  composeClientMessage,
  verifyComposedMessage,
} from "../../src/utils/messageComposer.js";

describe("Task 5 Client Loop Enhancements", () => {
  it("strips email signatures, quoted replies, and mobile footers while returning removed lines", () => {
    const raw = [
      "We need a 5-page clinic website by May 20.",
      "",
      "Best regards,",
      "Dr. Rao",
      "Sent from my iPhone",
      "",
      "On Mon, May 1 wrote:",
      "> Old thread message",
    ].join("\n");

    const result = cleanEmailOrChat(raw);
    expect(result.wasCleaned).toBe(true);
    expect(result.cleanedText).toBe("We need a 5-page clinic website by May 20.");
    expect(result.removedLines.some((l) => l.includes("Best regards"))).toBe(true);
  });

  it("encodes and decodes questions in URL fragment and handles oversized/corrupt links", () => {
    const questions = [
      { id: "q1", priority: 1, text: "What is your budget?", choices: ["$1k-$2k", "$2k-$5k"] },
      { id: "q2", priority: 2, text: "Target launch date?", choices: ["May 20", "June 1"] },
    ];
    const encoded = encodeQuestionsFragment(questions);
    expect(encoded.error).toBe("");
    expect(encoded.fragment.startsWith("q=")).toBe(true);

    const decoded = decodeQuestionsFragment(`#${encoded.fragment}`);
    expect(decoded.error).toBe("");
    expect(decoded.questions).toHaveLength(2);
    expect(decoded.questions[0].text).toBe("What is your budget?");

    const huge = Array.from({ length: 40 }, (_, i) => ({
      id: `q${i}`,
      priority: 1,
      text: `Long detailed question number ${i} asking about complex technical integration and compliance?`,
      choices: ["Option Alpha 123", "Option Beta 456", "Option Gamma 789"],
    }));
    const tooLong = encodeQuestionsFragment(huge);
    expect(tooLong.fragment).toBe("");
    expect(tooLong.error).toMatch(/too many questions/i);

    const bad = decodeQuestionsFragment("#q=not_valid_data!!!");
    expect(bad.questions).toEqual([]);
    expect(bad.error).toMatch(/could not read/i);
  });

  it("composes messages in English/Hinglish/Hindi and rejects injected numbers", () => {
    const qs = [
      { id: "q1", text: "What is your budget range?" },
      { id: "q2", text: "Who provides photos?" },
    ];
    const hinglish = composeClientMessage(qs, "short", "Hinglish");
    expect(hinglish.verified).toBe(true);
    expect(hinglish.message).toContain("What is your budget range?");
    expect(hinglish.message).toContain("Who provides photos?");

    const hindi = composeClientMessage(qs, "formal", "Hindi");
    expect(hindi.verified).toBe(true);
    expect(hindi.message).toContain("नमस्ते");

    // Verify safety check rejects messages containing unrequested numbers/prices
    expect(
      verifyComposedMessage("Hi! 1. What is your budget range? Price is $999.", [{ id: "q1", text: "What is your budget range?" }])
    ).toBe(false);
  });

  it("renders ClientAnswerPage from URL hash and handles empty hash gracefully", () => {
    window.location.hash = "";
    render(<ClientAnswerPage />);
    expect(screen.getByText(/No questions were found/i)).toBeInTheDocument();

    const encoded = encodeQuestionsFragment([
      { id: "q1", priority: 1, text: "Target launch week?", choices: ["Next week", "End of month"] },
    ]);
    window.location.hash = `#${encoded.fragment}`;
    render(<ClientAnswerPage />);
    expect(screen.getByText("Target launch week?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.getByDisplayValue("Next week")).toBeInTheDocument();
  });

  it("renders multi-round change log in ReviewTab", () => {
    render(
      <ReviewTab
        points={[{ id: "p1", label: "Confirmed", category: "date", point: "June 15", quote: "June 15", source: "client_answer" }]}
        vagueTerms={[]}
        warnings={[]}
        round={2}
        resolvedCount={1}
        openCount={3}
        changeLog={[
          {
            category: "date",
            field_label: "Deadline",
            before_label: "Unclear",
            after_label: "Confirmed",
            point: "June 15",
            client_quote: "June 15",
            summary: "Deadline: Unclear -> Confirmed, client said: 'June 15'",
          },
        ]}
      />
    );
    expect(screen.getByText("Clarification Round 2")).toBeInTheDocument();
    expect(screen.getByText(/1 resolved · 3 still open/i)).toBeInTheDocument();
    expect(screen.getByText(/Deadline: Unclear -> Confirmed/i)).toBeInTheDocument();
  });
});
