import { expect, type Page, test } from "@playwright/test";

const viewports = [
  { name: "phone portrait", width: 320, height: 568 },
  { name: "phone landscape", width: 568, height: 320 },
  { name: "tablet portrait", width: 768, height: 1024 },
  { name: "tablet landscape", width: 1024, height: 768 },
  { name: "desktop", width: 1280, height: 720 },
  { name: "wide desktop", width: 1536, height: 864 },
] as const;

const success = (data: unknown) => ({ success: true, data });
const workspace = {
  id: "1",
  name: "A very long responsive workspace name that must never push controls off screen",
  description: "Responsive smoke workspace",
  status: "active",
  role: "owner",
  business: "Teaching",
  storageQuota: 1024,
  storageUsed: 1,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
};
const workspaces = Array.from({ length: 6 }, (_, index) => ({
  ...workspace,
  id: String(index + 1),
  name: index === 0 ? workspace.name : `Secondary workspace ${index + 1}`,
}));
const user = {
  id: "user-1",
  username: "Alice Responsive",
  email: "alice@example.test",
  avatar: "",
  canAccessAllWorkspaces: true,
  isSystemAdmin: true,
};

async function mockRootApi(
  page: Page,
  authenticated = true,
  messages: Array<{
    id: string;
    sequence: number;
    role: "user" | "assistant";
    parts: Array<{ type: "text"; text: string }>;
    references: [];
    citation_status: "complete";
    created_at: string;
    turn_id: null;
    turn_status: null;
  }> = [],
) {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let status = 200;
    let body: unknown;

    if (path === "/api/auth/session") {
      if (authenticated) {
        body = success({
          user,
          workspaces: workspaces.map(({ id, name }) => ({ id, name })),
          expires_at: "2026-08-01T00:00:00Z",
          absolute_expires_at: "2026-08-07T00:00:00Z",
        });
      } else {
        status = 401;
        body = {
          success: false,
          error: { code: "UNAUTHORIZED", message: "Sign in required", retryable: false },
        };
      }
    } else if (path === "/api/auth/oauth/config") {
      body = success({ enabled: false, providerDisplayName: "单点登录" });
    } else if (path === "/api/auth/login") {
      body = success({
        user,
        workspaces: workspaces.map(({ id, name }) => ({ id, name })),
        expires_at: "2026-08-01T00:00:00Z",
        absolute_expires_at: "2026-08-07T00:00:00Z",
      });
    } else if (path === "/api/auth/logout") {
      body = null;
      status = 204;
    } else if (path === "/api/config/datasource") {
      body = success({ configured: true, url: "https://weknora.example/datasources" });
    } else if (path === "/api/workspaces") {
      body = success({
        user,
        activeWorkspaceId: workspace.id,
        workspaces,
        tenantRequired: false,
        canCreateWorkspace: true,
        authMethod: "password",
      });
    } else if (path === "/api/documents") {
      body = success({
        knowledgeBases: [{ id: "kb-1", name: "Responsive knowledge base" }],
        files: [
          {
            id: "doc-1",
            name: "An extraordinarily long document name that remains contained.md",
            fileType: "Markdown",
            sizeBytes: 42,
            knowledgeBaseId: "kb-1",
            parseStatus: "completed",
            enableStatus: "enabled",
            filePath: "doc-1",
            errorMessage: "",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
            processedAt: "2026-01-01T00:00:00Z",
          },
        ],
      });
    } else if (path === "/api/sessions" && method === "GET") {
      if (messages.length > 0) {
        body = success({
          items: [
            {
              id: "session-1",
              workspace_id: workspace.id,
              title: "Responsive conversation",
              workflow_id: "blank",
              message_count: messages.length,
              active_turn: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ],
          next_cursor: null,
        });
      } else {
        body = success({ items: [], next_cursor: null });
      }
    } else if (path === "/api/sessions/bootstrap" && method === "PUT") {
      body = success({
        session: {
          id: "session-1",
          workspace_id: workspace.id,
          title: "Responsive conversation",
          workflow_id: "blank",
          message_count: messages.length,
          active_turn: null,
          messages: { items: messages, next_cursor: null },
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        created: true,
      });
    } else if (
      method === "GET" &&
      /^\/api\/sessions\/[^/]+$/.test(path) &&
      path !== "/api/sessions"
    ) {
      body = success({
        id: path.split("/").pop(),
        workspace_id: workspace.id,
        title: "Responsive conversation",
        workflow_id: "blank",
        message_count: messages.length,
        active_turn: null,
        messages: { items: messages, next_cursor: null },
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      });
    } else if (path === `/api/workspaces/${workspace.id}/cards`) {
      body = success([]);
    } else {
      throw new Error(`Unexpected browser smoke request: ${method} ${path}`);
    }

    await route.fulfill({
      status,
      body: status === 204 ? "" : JSON.stringify(body),
      contentType: "application/json",
    });
  });
}

async function expectNoPageOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        body: document.body.scrollWidth - document.body.clientWidth,
      })),
    )
    .toEqual({ document: 0, body: 0 });
}

async function expectInsideViewport(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect(box?.y).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport?.width ?? 0);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0);
}

for (const viewport of viewports) {
  test(`${viewport.name}: root workspace stays operable without page overflow`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await mockRootApi(page);
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "开始一个新会话" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息内容" })).toBeVisible();
    await expect(page.getByRole("button", { name: "发送" })).toBeVisible();
    await expectNoPageOverflow(page);
  });
}

test("workspace choices stay above the session conversation pane", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await mockRootApi(page);
  await page.goto("/");

  await page.getByRole("combobox", { name: "知识空间" }).click();
  const choices = page.locator(".workspace-switcher-content");
  await expect(choices).toBeVisible();
  await expect
    .poll(() =>
      choices.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return (
          document
            .elementFromPoint(box.left + box.width / 2, box.bottom - 4)
            ?.closest(".workspace-switcher-content") === element
        );
      }),
    )
    .toBe(true);
});

test("phone drawer is bounded, traps focus, closes with Escape, and restores focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await mockRootApi(page);
  await page.goto("/");

  const trigger = page.getByRole("button", { name: "资料与会话" });
  await trigger.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectInsideViewport(page, '[role="dialog"][aria-labelledby]:not([hidden])');
  await expect(page.getByRole("button", { name: "关闭资料与会话" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("phone library drawer preserves file action styles", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    localStorage.setItem("sjtu-knowledge:retrieval:user-1:1", JSON.stringify({ "doc-1": true }));
  });
  await mockRootApi(page);
  await page.goto("/");

  await page.getByRole("button", { name: "资料与会话" }).click();
  const drawer = page.getByRole("dialog", { name: "资料与会话" });
  const clearSelection = drawer.getByRole("button", { name: "取消全选文件" });
  const createKnowledgeBase = drawer.getByRole("button", { name: "新建课程知识空间" });

  await expect(clearSelection).toHaveCSS("background-color", "rgb(37, 99, 235)");
  await expect(createKnowledgeBase).toHaveCSS("background-color", "rgb(37, 99, 235)");
  await expect(clearSelection).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(createKnowledgeBase).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(createKnowledgeBase).toHaveCSS("min-height", "44px");
});

test("low-height password login remains keyboard reachable and preserves input", async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await mockRootApi(page, false);
  await page.goto("/");

  const email = page.getByRole("textbox", { name: "邮箱" });
  await email.fill("alice@example.test");
  await page.getByLabel("密码").fill("secret");
  await page.getByRole("button", { name: "登录" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "登录" })).toBeInViewport();
  await expect(email).toHaveValue("alice@example.test");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "开始一个新会话" })).toBeVisible();
});

test("200% equivalent reflow keeps narrow and desktop core actions available", async ({ page }) => {
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 640, height: 360 },
  ]) {
    await page.setViewportSize(viewport);
    await page.unroute("**/api/**");
    await mockRootApi(page);
    await page.goto("/");
    await expect(page.getByRole("textbox", { name: "消息内容" })).toBeVisible();
    await expect(page.getByRole("button", { name: "发送" })).toBeVisible();
    await expectNoPageOverflow(page);
  }
});

test("404 route remains keyboard reachable at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/missing-route");
  await expect(page.getByRole("heading", { name: "页面不存在" })).toBeVisible();
  const home = page.getByRole("link", { name: "返回首页" });
  await home.focus();
  await expect(home).toBeFocused();
  await expectNoPageOverflow(page);
});

test("message Fork menu stays above following conversation bubbles", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const messages = [
    {
      id: "message-1",
      sequence: 1,
      role: "user" as const,
      parts: [{ type: "text" as const, text: "First message" }],
      references: [] as [],
      citation_status: "complete" as const,
      created_at: "2026-01-01T00:00:00Z",
      turn_id: null,
      turn_status: null,
    },
    {
      id: "message-2",
      sequence: 2,
      role: "assistant" as const,
      parts: [{ type: "text" as const, text: "Following conversation bubble" }],
      references: [] as [],
      citation_status: "complete" as const,
      created_at: "2026-01-01T00:00:01Z",
      turn_id: null,
      turn_status: null,
    },
  ];
  await mockRootApi(page, true, messages);
  await page.goto("/");

  await page.getByRole("button", { name: "消息操作 First message" }).click();
  const fork = page.getByRole("menuitem", { name: "Fork First message" });
  await expect(fork).toBeVisible();
  await expect
    .poll(async () =>
      fork.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
      }),
    )
    .toBe(true);
});

test("assistant TeX and Mermaid render safely without responsive overflow", async ({ page }) => {
  const markdown = [
    "Inline $E=mc^2$.",
    "",
    "$$\\int_0^1 x^2 dx$$",
    "",
    "```mermaid",
    "flowchart LR",
    "A[开始] --> B[完成]",
    "```",
  ].join("\n");
  const messages = [
    {
      id: "rich-assistant",
      sequence: 1,
      role: "assistant" as const,
      parts: [{ type: "text" as const, text: markdown }],
      references: [] as [],
      citation_status: "complete" as const,
      created_at: "2026-01-01T00:00:00Z",
      turn_id: null,
      turn_status: null,
    },
  ];
  await mockRootApi(page, true, messages);

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const bubble = page.locator('[data-message-id="rich-assistant"]');
    await expect(bubble.locator(".katex")).toHaveCount(2);
    await expect(bubble.locator(".katex-display")).toHaveCount(1);
    const diagram = bubble.locator(".workspace-mermaid svg");
    await expect(diagram).toBeVisible();
    await expect(diagram).toContainText("开始");
    await expect(diagram).toContainText("完成");
    await expect(bubble.locator(".workspace-special-error")).toHaveCount(0);
    await expectNoPageOverflow(page);
    const widths = await Promise.all([
      diagram.evaluate((element) => element.getBoundingClientRect().width),
      bubble.evaluate((element) => element.getBoundingClientRect().width),
    ]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);
  }
});

test("invalid and hostile rich Markdown keeps safe copyable source", async ({ page }) => {
  const markdown = [
    "$$\\notacommand{$$",
    "",
    "```mermaid",
    'flowchart LR\nA["<script>bad()</script><span onclick=bad()>label</span>"] -->',
    "```",
  ].join("\n");
  const messages = [
    {
      id: "invalid-rich-assistant",
      sequence: 1,
      role: "assistant" as const,
      parts: [{ type: "text" as const, text: markdown }],
      references: [] as [],
      citation_status: "complete" as const,
      created_at: "2026-01-01T00:00:00Z",
      turn_id: null,
      turn_status: null,
    },
  ];
  await mockRootApi(page, true, messages);
  await page.goto("/");

  const bubble = page.locator('[data-message-id="invalid-rich-assistant"]');
  await expect(
    bubble.locator('.workspace-special-error[role="status"]', { hasText: "公式渲染失败" }),
  ).toBeVisible();
  await expect(
    bubble.locator('.workspace-special-error[role="status"]', { hasText: "图表渲染失败" }),
  ).toBeVisible();
  await expect(bubble.locator("code.workspace-special-source")).toHaveCount(2);
  await expect(bubble.locator("script, foreignObject, [onclick], [onload]")).toHaveCount(0);
});
