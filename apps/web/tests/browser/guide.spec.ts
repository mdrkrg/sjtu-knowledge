import { expect, type Page, test } from "@playwright/test";

async function workspace(page: Page, authMethod: "lti" | "password") {
  const user = {
    id: "student",
    username: "Student",
    email: "student@example.test",
    avatar: "",
    canAccessAllWorkspaces: false,
    isSystemAdmin: false,
  };
  const course = {
    id: "1",
    name: "课程资料",
    description: "",
    status: "active",
    role: "viewer",
    business: "",
    storageQuota: 1024,
    storageUsed: 0,
    createdAt: "",
    updatedAt: "",
  };
  const requests: string[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    requests.push(`${request.method()} ${path}`);
    let data: unknown;
    if (path === "/api/auth/session") {
      data = {
        user,
        workspaces: [course],
        auth_method: authMethod,
        expires_at: "2099-01-01T00:00:00Z",
        absolute_expires_at: "2099-01-07T00:00:00Z",
      };
    } else if (path === "/api/workspaces") {
      data = {
        user,
        workspaces: [course],
        activeWorkspaceId: "1",
        authMethod,
        tenantRequired: false,
        canCreateWorkspace: false,
      };
    } else if (path === "/api/documents") {
      data = { knowledgeBases: [], files: [] };
    } else if (path === "/api/sessions" && request.method() === "GET") {
      data = { items: [], next_cursor: null };
    } else if (path === "/api/workspaces/1/cards" && request.method() === "GET") {
      data = [];
    } else {
      throw new Error(`Unexpected guide request: ${request.method()} ${path}`);
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ success: true, data }),
    });
  });
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "消息内容" })).toBeVisible();
  await expect.poll(() => requests.includes("GET /api/workspaces/1/cards")).toBe(true);
  return requests;
}

async function expectVisibleGuide(page: Page) {
  await expect(async () => {
    const bubble = await page.locator(".guide-bubble").boundingBox();
    const target = await page.locator(".guide-spotlight").boundingBox();
    const viewport = page.viewportSize();
    expect(bubble).not.toBeNull();
    expect(target).not.toBeNull();
    if (!bubble || !target || !viewport) return;
    expect(bubble.x).toBeGreaterThanOrEqual(0);
    expect(bubble.y).toBeGreaterThanOrEqual(0);
    expect(bubble.x + bubble.width).toBeLessThanOrEqual(viewport.width);
    expect(bubble.y + bubble.height).toBeLessThanOrEqual(viewport.height);
    expect(target.width).toBeGreaterThan(0);
    expect(target.height).toBeGreaterThan(0);
    expect(target.y + target.height).toBeLessThanOrEqual(viewport.height);
    const overlapWidth =
      Math.min(bubble.x + bubble.width, target.x + target.width) - Math.max(bubble.x, target.x);
    const overlapHeight =
      Math.min(bubble.y + bubble.height, target.y + target.height) - Math.max(bubble.y, target.y);
    expect(overlapWidth <= 0 || overlapHeight <= 0).toBe(true);
  }).toPass({ timeout: 5000 });
}

test("desktop: inline fixture guide preserves the real workspace", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const requests = await workspace(page, "password");
  const draft = page.getByRole("textbox", { name: "消息内容" });
  await draft.fill("我的真实草稿，不要发送");
  const originalRequests = [...requests];
  const url = page.url();
  const trigger = page.getByRole("button", { name: "使用指引", exact: true });
  await trigger.click();
  await expect(page.getByRole("dialog", { name: "欢迎进入教程模式" })).toBeVisible();
  await expect(page.getByRole("button", { name: "开始", exact: true })).toBeFocused();
  await expectVisibleGuide(page);
  await expect(page.getByText(/这是示例演示/)).toHaveCount(1);
  await page.getByRole("button", { name: "开始", exact: true }).click();
  for (const [index, title] of [
    "输入你的问题",
    "发送并等待回答",
    "核对引用原文",
    "划词创建卡片",
  ].entries()) {
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    const next = page.getByRole("button", { name: "下一步", exact: true });
    await expect(next).toBeEnabled();
    await expect(page.locator(".guide-progress")).toHaveText(`${index + 1} / 6`);
    await expect(page.getByRole("button", { name: "完成", exact: true })).toHaveCount(0);
    await expectVisibleGuide(page);
    if (title === "核对引用原文") {
      await expect(page.locator(".guide-source mark")).toHaveText("选题应在第 10 周前确定。");
      await page.setViewportSize({ width: 768, height: 800 });
      await expect(page.locator(".guide-right")).toHaveCSS("width", "768px");
      await expectVisibleGuide(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.locator(".guide-right")).toHaveCSS("width", "400px");
    }
    if (title !== "划词创建卡片") await next.click();
  }
  await expect(page.locator(".guide-scene .workspace-board-card")).toContainText(
    "选题应在第 10 周前确定。",
  );
  await page.getByRole("button", { name: "下一步", exact: true }).click();
  const next = page.getByRole("button", { name: "下一步", exact: true });
  await expect(next).toBeEnabled();
  await expect(page.locator(".guide-progress")).toHaveText("5 / 6");
  await expect(page.locator(".guide-scene .workspace-board-card")).toContainText(
    "第 10 周前确定项目选题，并提前准备资料。",
  );
  await page.getByRole("button", { name: "上一步", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "划词创建卡片" })).toBeVisible();
  await expect(page.locator(".guide-scene .workspace-board-card")).toContainText(
    "选题应在第 10 周前确定。",
  );
  await page.getByRole("button", { name: "下一步", exact: true }).click();
  await expect(next).toBeEnabled();
  await next.click();
  await expect(page.getByRole("dialog", { name: "从卡片回到来源消息" })).toBeVisible();
  await expect(page.locator(".guide-progress")).toHaveText("6 / 6");
  await expect(page.locator('[data-source-highlighted="true"]')).toContainText(
    "选题应在第 10 周前确定。",
  );
  const complete = page.getByRole("button", { name: "完成", exact: true });
  await expect(complete).toBeEnabled();
  await expectVisibleGuide(page);
  await complete.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(draft).toHaveValue("我的真实草稿，不要发送");
  await expect(trigger).toBeFocused();
  expect(page.url()).toBe(url);
  expect(requests).toEqual(originalRequests);

  await trigger.click();
  await expect(page.getByRole("dialog", { name: "欢迎进入教程模式" })).toBeVisible();
  await expect(page.getByRole("button", { name: "开始", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".guide-bubble")))).toBe(
    true,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

for (const viewport of [
  { name: "LTI phone", width: 390, height: 844 },
  { name: "LTI landscape", width: 568, height: 320 },
]) {
  test(`${viewport.name}: panels and card source remain reachable`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await workspace(page, "lti");
    const trigger = page.getByRole("button", { name: "使用指引", exact: true });
    await trigger.click();
    await expect(page.getByRole("button", { name: "开始", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "开始", exact: true }).click();
    const next = page.getByRole("button", { name: "下一步", exact: true });
    for (let index = 0; index < 2; index++) await next.click();
    await expect(page.locator(".guide-source mark")).toBeVisible();
    await expectVisibleGuide(page);
    await next.click();
    await expect(page.locator(".guide-right-open .workspace-board-card")).toBeVisible();
    await expectVisibleGuide(page);
    await next.click();
    await next.click();
    await expect(page.locator('[data-source-highlighted="true"]')).toBeVisible();
    await expectVisibleGuide(page);
    await page.getByRole("button", { name: "退出指引" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

test("keyboard entry and playback keep focus on the guide controls", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const requests = await workspace(page, "lti");
  const before = [...requests];
  const trigger = page.getByRole("button", { name: "使用指引", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const primary = page.locator("[data-guide-primary]");
  await expect(primary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(primary).toHaveAttribute("aria-disabled", "true");
  await expect(primary).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await expect(page.locator(".guide-progress")).toHaveText("1 / 6");
  await expect(primary).toHaveText("下一步");
  await expect(primary).toBeEnabled();
  await expect(primary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".guide-progress")).toHaveText("2 / 6");
  await expect(primary).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(requests).toEqual(before);
});

test("exit during playback resets the guide and blocks interaction with the workspace", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const requests = await workspace(page, "lti");
  const before = [...requests];
  const trigger = page.getByRole("button", { name: "使用指引", exact: true });
  await trigger.click();
  await page.getByRole("button", { name: "开始", exact: true }).click();
  await expect(page.getByRole("button", { name: "演示中…" })).toBeDisabled();
  await page.getByRole("button", { name: "暂停演示" }).click();
  await page.getByRole("button", { name: "上一步", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "欢迎进入教程模式" })).toBeVisible();
  await expect(page.locator(".guide-scene")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "上一步", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "开始", exact: true }).click();
  const composer = await page.locator(".guide-composer textarea").boundingBox();
  expect(composer).not.toBeNull();
  if (composer) await page.mouse.click(composer.x + 10, composer.y + 10);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("TEXTAREA");
  const exit = page.getByRole("button", { name: "退出指引" });
  await expect(exit).toBeEnabled();
  await exit.click();
  await trigger.click();
  await expect(page.getByRole("dialog", { name: "欢迎进入教程模式" })).toBeVisible();
  await expect(page.locator(".guide-scene")).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(requests).toEqual(before);
});
