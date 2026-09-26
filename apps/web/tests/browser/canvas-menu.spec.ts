import { expect, test } from "@playwright/test";

const success = (data: unknown) => ({ success: true, data });

test("Canvas menu stays open while configuration loads and closes outside", async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let data: unknown;
    if (path === "/api/auth/session") {
      data = {
        user: {
          id: "user-1",
          username: "Alice",
          email: "alice@example.test",
          avatar: "",
          canAccessAllWorkspaces: true,
          isSystemAdmin: true,
        },
        workspaces: [{ id: "1", name: "Workspace" }],
        expires_at: "2026-08-01T00:00:00Z",
        absolute_expires_at: "2026-08-07T00:00:00Z",
      };
    } else if (path === "/api/workspaces") {
      data = {
        user: {
          id: "user-1",
          username: "Alice",
          email: "alice@example.test",
          avatar: "",
          canAccessAllWorkspaces: true,
          isSystemAdmin: true,
        },
        activeWorkspaceId: "1",
        workspaces: [
          {
            id: "1",
            name: "Workspace",
            description: "",
            status: "active",
            role: "owner",
            business: "",
            storageQuota: 1024,
            storageUsed: 0,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
        tenantRequired: false,
        canCreateWorkspace: true,
        authMethod: "password",
      };
    } else if (path === "/api/documents") {
      data = { knowledgeBases: [], files: [] };
    } else if (path === "/api/sessions" && request.method() === "GET") {
      data = { items: [], next_cursor: null };
    } else if (path === "/api/sessions/bootstrap") {
      data = {
        session: {
          id: "session-1",
          workspace_id: "1",
          title: "Conversation",
          workflow_id: "blank",
          message_count: 0,
          active_turn: null,
          messages: { items: [], next_cursor: null },
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        created: true,
      };
    } else if (path === "/api/workspaces/1/cards") {
      data = [];
    } else if (path === "/api/config/datasource") {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 500);
      await promise;
      data = { configured: true, url: "https://weknora.example/datasources" };
    } else {
      throw new Error(`Unexpected request: ${request.method()} ${path}`);
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(success(data)),
    });
  });

  await page.goto("/");
  const trigger = page.getByRole("button", { name: "同步 Canvas" });
  await trigger.click();
  await expect(page.getByRole("menuitem", { name: "立即同步" })).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");

  await expect(page.getByRole("menuitem", { name: "配置数据源" })).toBeEnabled();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");

  await page.mouse.click(50, 500);
  await expect(page.getByRole("menuitem", { name: "立即同步" })).toBeHidden();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
});
