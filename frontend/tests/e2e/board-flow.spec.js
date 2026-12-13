import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("Workspace Kanban board end-to-end flow and axe accessibility", async ({ page }) => {
  let tasks = [
    {
      id: "t-brief-1",
      project_id: "proj-1",
      title: "Build booking form",
      description: "Connect clinic appointment form",
      status: "To Do",
      position: 1024,
      assignee_id: "u-admin",
      assignee_name: "Alice Admin",
      created_by: "u-admin",
      priority: "high",
      due_date: null,
      labels: ["frontend"],
      weight: 3,
      source_point_id: "pt-2",
      source_quote: "online appointment booking form",
      version: 1,
      checklist_items: [],
      comments: [],
      time_entries: [],
      total_minutes: 0,
    },
  ];

  await page.route("**/health", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", google_client_id: "", demo_login: false }),
    })
  );

  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: "u-admin",
          email: "alice@example.com",
          name: "Alice Admin",
          skills: ["React"],
          is_demo: false,
        },
        csrf_token: "e2e-csrf",
      }),
    })
  );

  await page.route("**/api/workspaces", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "ws-1",
          name: "Dental Studio Team",
          created_by: "u-admin",
          my_role: "admin",
          member_count: 1,
          is_demo: false,
        },
      ]),
    })
  );

  await page.route("**/api/workspaces/ws-1/projects", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        { id: "proj-1", workspace_id: "ws-1", name: "Dental Clinic Site", task_count: 1 },
      ]),
    })
  );

  await page.route("**/api/projects/proj-1/changes**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tasks: [],
        activity: [],
        presence: [],
        server_time: "2026-12-13T10:00:00Z",
      }),
    })
  );

  await page.route("**/api/projects/proj-1", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        project: {
          id: "proj-1",
          workspace_id: "ws-1",
          name: "Dental Clinic Site",
          description: "Clinic site delivery",
          my_role: "admin",
        },
        columns: ["Backlog", "To Do", "In Progress", "Review", "Done", "Waiting for client"],
        tasks,
        members: [{ user_id: "u-admin", name: "Alice Admin", email: "alice@example.com", skills: ["React"] }],
        activity: [],
        presence: [],
        server_time: "2026-12-13T10:00:00Z",
      }),
    })
  );

  await page.route("**/api/projects/proj-1/tasks", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    const created = {
      id: "t-new-2",
      project_id: "proj-1",
      title: body.title,
      description: "",
      status: body.status || "Backlog",
      position: 2048,
      assignee_id: null,
      assignee_name: null,
      created_by: "u-admin",
      priority: "medium",
      due_date: null,
      labels: [],
      weight: 1,
      source_quote: null,
      version: 1,
      checklist_items: [],
      comments: [],
      time_entries: [],
      total_minutes: 0,
    };
    tasks = [...tasks, created];
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(created) });
  });

  await page.route("**/api/tasks/*/move", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    const updated = { ...tasks[0], status: body.status, version: 2 };
    tasks = [updated, ...tasks.slice(1)];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(updated) });
  });

  await page.goto("/workspace");

  await expect(page.getByRole("button", { name: "Build booking form", exact: true })).toBeVisible();
  await expect(page.getByText("Waiting for client")).toBeVisible();

  // Desktop accessibility check
  const desktopAxe = await new AxeBuilder({ page }).analyze();
  expect(desktopAxe.violations).toEqual([]);

  // Add card inline in Backlog
  await page.getByLabel("Backlog column").getByRole("button", { name: "+ Add card" }).click();
  await page.getByLabel("New card title in Backlog").fill("Setup staging domain");
  await page.getByLabel("Backlog column").getByRole("button", { name: "Add card" }).click();
  await expect(page.getByRole("button", { name: "Setup staging domain", exact: true })).toBeVisible();

  // Open brief-linked card and move to In Progress
  await page.getByRole("button", { name: "Build booking form", exact: true }).click();
  await expect(page.getByText(/From the confirmed brief:/i)).toBeVisible();
  await page.getByLabel("Column", { exact: true }).selectOption("In Progress");
  await expect(page.getByRole("status").filter({ hasText: /Moved 'Build booking form' to In Progress/i })).toBeVisible();
  await page.getByRole("button", { name: "Close modal" }).click();

  // Switch views cleanly
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("button", { name: "Board", exact: true }).click();

  // Mobile 375px layout + axe check
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileAxe = await new AxeBuilder({ page }).analyze();
  expect(mobileAxe.violations).toEqual([]);
});
