import { expect, test } from "@playwright/test";

test("full freelancer flow with mocked API: paste -> analyse -> review -> confirm -> recheck -> brief -> checklist -> copy", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.route("**/health", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", features: {}, google_client_id: "", demo_login: false }),
    });
  });

  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ detail: "Not authenticated" }),
    });
  });

  await page.route("**/api/analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        points: [
          {
            id: "p1",
            label: "Confirmed",
            category: "deliverable",
            point: "Website build",
            quote: "website",
            source: "request",
            note: "Clear deliverable",
            unverified: false,
            needs_human_review: false,
            review_reasons: [],
            why_label: "Quote verified word-for-word.",
          },
          {
            id: "p2",
            label: "Unclear",
            category: "style",
            point: "Modern visual style",
            quote: "modern",
            source: "request",
            note: "Subjective wording",
            unverified: false,
            needs_human_review: false,
            review_reasons: [],
            why_label: "Quote verified, marked Unclear.",
          },
          {
            id: "p3",
            label: "Missing",
            category: "budget",
            point: "Budget missing",
            quote: null,
            source: "request",
            note: "Not stated",
            unverified: false,
            needs_human_review: false,
            review_reasons: [],
            why_label: "No quote found in source text.",
          },
          {
            id: "p4",
            label: "Missing",
            category: "date",
            point: "Deadline missing",
            quote: null,
            source: "request",
            note: "Not stated",
            unverified: false,
            needs_human_review: false,
            review_reasons: [],
            why_label: "No quote found in source text.",
          },
        ],
        vague_terms: [
          { term: "modern", quote: "modern", why: "Needs design references." },
        ],
        questions: [
          {
            id: "q1",
            priority: 1,
            point_id: "p3",
            text: "What is your budget range?",
            choices: ["$1,500-$3,000", "$3,000-$5,000"],
          },
          {
            id: "q2",
            priority: 2,
            point_id: "p4",
            text: "Target launch date?",
            choices: ["June 15", "July 1"],
          },
        ],
        brief: [
          { field: "Deliverable", value: "Website build", from_point_id: "p1", quote: "website" },
          { field: "Scope / pages", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Features", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Style", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Deadline", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Content provided by", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Budget", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Definition of done", value: "To be confirmed", from_point_id: null, quote: null },
        ],
        checklist: [{ id: "chk-1", text: "Website build", done: false }],
        warnings: [],
        verification_report: {
          quotes_checked: 2,
          quotes_verified: 2,
          downgraded_to_missing: 0,
          facts_rejected: 0,
          downgraded_items: [],
        },
        readiness: {
          score: 17,
          status: "Ask the client first",
          formula: "Confirmed field weights minus penalties.",
          breakdown: [],
        },
        change_log: [],
        resolved_count: 1,
        open_count: 3,
        demo_mode: false,
        features: {},
      }),
    });
  });

  await page.route("**/api/recheck", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        points: [
          {
            id: "p1",
            label: "Confirmed",
            category: "deliverable",
            point: "Website build",
            quote: "website",
            source: "request",
            note: "Clear deliverable",
            unverified: false,
          },
          {
            id: "p3",
            label: "Confirmed",
            category: "budget",
            point: "$1,500-$3,000",
            quote: null,
            source: "user_confirmed",
            note: "Confirmed by you from Questions.",
            unverified: false,
          },
          {
            id: "p4",
            label: "Confirmed",
            category: "date",
            point: "Launch by June 20",
            quote: "Launch by June 20",
            source: "client_answer",
            note: "Confirmed in reply.",
            unverified: false,
          },
        ],
        vague_terms: [],
        questions: [],
        brief: [
          { field: "Deliverable", value: "Website build", from_point_id: "p1", quote: "website" },
          { field: "Scope / pages", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Features", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Style", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Deadline", value: "Launch by June 20", from_point_id: "p4", quote: "Launch by June 20" },
          { field: "Content provided by", value: "To be confirmed", from_point_id: null, quote: null },
          { field: "Budget", value: "$1,500-$3,000", from_point_id: "p3", quote: null },
          { field: "Definition of done", value: "To be confirmed", from_point_id: null, quote: null },
        ],
        checklist: [{ id: "chk-1", text: "Website build", done: false }],
        warnings: [],
        verification_report: {
          quotes_checked: 2,
          quotes_verified: 2,
          downgraded_to_missing: 0,
          facts_rejected: 0,
          downgraded_items: [],
        },
        readiness: {
          score: 50,
          status: "Ask the client first",
          formula: "Confirmed field weights minus penalties.",
          breakdown: [],
        },
        change_log: [
          {
            category: "date",
            field_label: "Deadline",
            before_label: "Missing",
            after_label: "Confirmed",
            point: "Launch by June 20",
            client_quote: "Launch by June 20",
            summary: "Deadline: Missing -> Confirmed, client said: 'Launch by June 20'",
          },
        ],
        resolved_count: 3,
        open_count: 0,
        demo_mode: false,
        features: {},
      }),
    });
  });

  await page.goto("/");

  // 1. Paste & live vagueness meter
  await page.getByLabel("Paste ONE client request").fill("Build a modern website quickly.");
  await expect(page.getByText("vague words found: 2")).toBeVisible();

  // 2. Analyse -> Review
  await page.getByRole("button", { name: "Analyse request" }).click();
  await expect(page.getByText("Code Verification Report")).toBeVisible();
  await expect(page.getByText("Ask the client first")).toBeVisible();

  // 3. Questions -> quick-pick Confirm
  await page.getByRole("tab", { name: /Questions/i }).click();
  await page.getByRole("button", { name: "$1,500-$3,000" }).click();
  await page.getByRole("button", { name: "Confirm" }).first().click();
  await expect(page.getByText(/Confirmed in brief:/)).toBeVisible();

  // 4. Paste client answers -> Re-check
  await page.getByLabel(/Client’s answers/i).fill("Launch by June 20.");
  await page.getByRole("button", { name: "Re-check" }).click();
  await page.getByRole("tab", { name: /Review/i }).click();
  await expect(page.getByText("Clarification Round 2")).toBeVisible();
  await expect(page.getByText(/Deadline: Missing -> Confirmed/i)).toBeVisible();

  // 5. Brief & Checklist -> edit brief -> tick checklist -> copy
  await page.getByRole("tab", { name: /Brief & Checklist/i }).click();
  const deliverableBox = page.getByRole("textbox", { name: "Deliverable", exact: true });
  await expect(deliverableBox).toHaveValue("Website build");
  await deliverableBox.fill("Custom marketing website");

  await page.getByLabel("Website build").check();
  await expect(page.getByText("1 of 1 done")).toBeVisible();

  await page.getByRole("button", { name: "Copy brief" }).click();
  await expect(page.getByText("Project brief copied to clipboard.")).toBeVisible();
});
