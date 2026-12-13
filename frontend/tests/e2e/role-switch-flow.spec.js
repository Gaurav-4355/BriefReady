import { expect, test } from "@playwright/test";

test("Demo as Admin approves suggestion & creates invite, then Switch demo role to Member enforces RBAC UI", async ({
  page,
}) => {
  let activeRole = null;
  let suggestions = [
    {
      id: "sug-demo-1",
      title: "Configure online booking",
      description: "Verified requirement",
      status: "To Do",
      priority: "high",
      weight: 2,
      assignee_id: null,
      source_point_id: "pt-1",
      source_quote: "online booking",
      suggested_assignee_id: "u-demo-member",
      suggested_assignee_name: "Demo Member (DEMO)",
      suggestion_reason: "skill match: React; 1 open task",
    },
  ];
  let boardTasks = [
    {
      id: "t-member-1",
      project_id: "proj-demo-1",
      title: "Member assigned card",
      description: "Build React pages",
      status: "In Progress",
      position: 1024,
      assignee_id: "u-demo-member",
      assignee_name: "Demo Member (DEMO)",
      created_by: "u-demo-admin",
      priority: "high",
      due_date: null,
      labels: ["react"],
      weight: 2,
      source_quote: null,
      version: 1,
      checklist_items: [],
      comments: [],
      time_entries: [],
      total_minutes: 0,
    },
    {
      id: "t-admin-1",
      project_id: "proj-demo-1",
      title: "Admin setup card",
      description: "Backend config",
      status: "To Do",
      position: 2048,
      assignee_id: "u-demo-admin",
      assignee_name: "Demo Admin (DEMO)",
      created_by: "u-demo-admin",
      priority: "medium",
      due_date: null,
      labels: ["backend"],
      weight: 1,
      source_quote: null,
      version: 1,
      checklist_items: [],
      comments: [],
      time_entries: [],
      total_minutes: 0,
    },
  ];

  await page.route("**/api/auth/config", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        google_client_id: "",
        demo_login_enabled: true,
        workspace_enabled: true,
        debug_setup: false,
      }),
    })
  );

  await page.route("**/api/auth/setup-status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        client_id_configured: false,
        backend_reachable: true,
        database_reachable: true,
        cookie_echoed: true,
      }),
    })
  );

  await page.route("**/health", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", db: "ok", google_client_id: "", demo_login: true }),
    })
  );

  await page.route("**/api/auth/me", (route) => {
    if (!activeRole) {
      return route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Authentication required." }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: activeRole === "admin" ? "u-demo-admin" : "u-demo-member",
          email: activeRole === "admin" ? "demo@briefready.local" : "demo-member@briefready.local",
          name: activeRole === "admin" ? "Demo Admin (DEMO)" : "Demo Member (DEMO)",
          skills: ["React"],
          is_demo: true,
          demo_role: activeRole,
        },
        csrf_token: `csrf-${activeRole}`,
      }),
    });
  });

  await page.route("**/api/auth/demo", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    activeRole = body.role === "member" ? "member" : "admin";
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: activeRole === "admin" ? "u-demo-admin" : "u-demo-member",
          email: activeRole === "admin" ? "demo@briefready.local" : "demo-member@briefready.local",
          name: activeRole === "admin" ? "Demo Admin (DEMO)" : "Demo Member (DEMO)",
          skills: ["React"],
          is_demo: true,
          demo_role: activeRole,
        },
        csrf_token: `csrf-${activeRole}`,
      }),
    });
  });

  await page.route("**/api/workspaces", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "ws-demo",
          name: "Demo Agency Workspace (DEMO)",
          created_by: "u-demo-admin",
          my_role: activeRole || "admin",
          member_count: 2,
          is_demo: true,
        },
      ]),
    })
  );

  await page.route("**/api/workspaces/ws-demo/members", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        { user_id: "u-demo-admin", email: "demo@briefready.local", name: "Demo Admin (DEMO)", role: "admin", skills: [], joined_at: "2026-12-13T00:00:00Z" },
        { user_id: "u-demo-member", email: "demo-member@briefready.local", name: "Demo Member (DEMO)", role: "member", skills: ["React"], joined_at: "2026-12-13T00:00:00Z" },
      ]),
    })
  );

  await page.route("**/api/workspaces/ws-demo/invites", (route) => {
    if (activeRole !== "admin") {
      return route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Admin role required for this action." }),
      });
    }
    if (route.request().method() === "POST") {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: "inv-demo-1",
          workspace_id: "ws-demo",
          email: "teammate@example.com",
          role: "member",
          expires_at: "2026-12-20T00:00:00Z",
          accepted_at: null,
          invite_token: "demo-invite-token-12345",
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });

  await page.route("**/api/workspaces/ws-demo/projects", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        { id: "proj-demo-1", workspace_id: "ws-demo", name: "Clinic Launch (DEMO)", has_brief: true, task_count: boardTasks.length },
      ]),
    })
  );

  await page.route("**/api/projects/proj-demo-1/task-suggestions/approve", (route) => {
    if (activeRole !== "admin") {
      return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ detail: "Admin role required." }) });
    }
    boardTasks = [
      ...boardTasks,
      {
        ...suggestions[0],
        id: "t-approved-1",
        status: "To Do",
        position: 3072,
        assignee_id: "u-demo-member",
        assignee_name: "Demo Member (DEMO)",
        created_by: "u-demo-admin",
        labels: [],
        checklist_items: [],
        comments: [],
        time_entries: [],
        total_minutes: 0,
        version: 1,
      },
    ];
    suggestions = [];
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ approved_ids: ["sug-demo-1"], rejected_ids: [] }),
    });
  });

  await page.route("**/api/projects/proj-demo-1/task-suggestions", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ my_role: activeRole || "admin", suggestions }),
    })
  );

  await page.route("**/api/projects/proj-demo-1/changes**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ tasks: [], activity: [], presence: [] }) })
  );

  await page.route("**/api/projects/proj-demo-1", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        project: { id: "proj-demo-1", workspace_id: "ws-demo", name: "Clinic Launch (DEMO)", has_brief: true, my_role: activeRole || "admin" },
        columns: ["Backlog", "To Do", "In Progress", "Review", "Done", "Waiting for client"],
        tasks: boardTasks,
        members: [
          { user_id: "u-demo-admin", name: "Demo Admin (DEMO)" },
          { user_id: "u-demo-member", name: "Demo Member (DEMO)" },
        ],
        activity: [],
        presence: [],
        server_time: "2026-12-13T10:00:00Z",
      }),
    })
  );

  await page.goto("/workspace");

  // Sign-in gate hides broken setup warnings and shows clean Demo Admin / Demo Member note
  await expect(page.getByText(/Demo workspace:/i)).toBeVisible();
  await expect(page.getByText(/sample data, resets on restart\./i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Demo as Admin" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Demo as Member" })).toBeVisible();

  // Sign in as Demo Admin
  await page.getByRole("button", { name: "Demo as Admin" }).click();
  await expect(page.getByText(/You are viewing the demo as Admin/i)).toBeVisible();
  await expect(page.getByText(/What can I do as Admin\?/i)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Invites" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Task suggestions" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Workspace settings" })).toBeVisible();

  // Admin invites teammate
  await page.getByRole("tab", { name: "Invites" }).click();
  await page.getByPlaceholder("teammate@example.com").fill("teammate@example.com");
  await page.getByRole("button", { name: "Create invite link" }).click();
  await expect(page.getByLabel("Created invite link")).toBeVisible();

  // Admin approves task suggestion
  await page.getByRole("tab", { name: "Task suggestions" }).click();
  await page.getByRole("button", { name: "Approve selected" }).click();
  await page.getByRole("tab", { name: "Boards" }).click();
  await expect(page.getByRole("button", { name: "Configure online booking", exact: true })).toBeVisible();

  // Switch demo role to Member
  await page.getByRole("button", { name: /Switch demo role \(Member\)/i }).click();
  await expect(page.getByText(/You are viewing the demo as Member/i)).toBeVisible();
  await expect(page.getByText(/What can I do as Member\?/i)).toBeVisible();

  // Admin-only tabs must be gone for Member
  await expect(page.getByRole("tab", { name: "Invites" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Task suggestions" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Workspace settings" })).toHaveCount(0);

  // My tasks tab filters to Member's assigned tasks
  await page.getByRole("tab", { name: "My tasks" }).click();
  await expect(page.getByRole("button", { name: "Member assigned card", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Admin setup card", exact: true })).toHaveCount(0);

  // Server still enforces 403 if Member directly calls an admin endpoint
  const status = await page.evaluate(async () => {
    const r = await fetch("/api/workspaces/ws-demo/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": "csrf-member" },
      body: JSON.stringify({ email: "x@y.com", role: "member" }),
    });
    return r.status;
  });
  expect(status).toBe(403);
});
