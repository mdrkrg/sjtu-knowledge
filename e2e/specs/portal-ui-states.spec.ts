import { createHash, randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import {
  portalPath,
  portalUrl,
  resolveConfig,
  SPEC_TIMEOUT_MS,
  UI_BOOT_TIMEOUT_MS,
} from "../harness/config";
import { withClient } from "../harness/db";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { expectNoHorizontalOverflow } from "../harness/layout";
import { seedGrants } from "../harness/provisioning-seed";

const config = resolveConfig();
const courseId = 990901;
const emptyCourseId = 990902;
const adminEmail = "portal-ui-admin@example.edu";
const teacherEmail = "portal-ui-teacher@example.edu";
const studentEmail = "longstudentidentifierfortestingrosterscrollwithoutwordbreaks@example.edu";
const diagnostic = "internal roster diagnostic sentinel";

// Real routes, session lookup and PostgreSQL projections. Only the slow-load
// case intercepts HTTP; layout assertions use the same real course records.
test.describe("portal page states", () => {
  test.describe.configure({ timeout: SPEC_TIMEOUT_MS });

  let portal: ProcessHandle | undefined;

  async function signIn(page: Page, email: string): Promise<void> {
    const token = randomUUID();
    await withClient(config.provisioningDbUrl, (client) =>
      client.query(
        `INSERT INTO portal_sessions (id, token_hash, canvas_user_id, email, display_name, expires_at)
         VALUES ($1, $2, 'portal-ui-user', $3, 'Portal UI test', now() + interval '1 hour')`,
        [randomUUID(), createHash("sha256").update(token).digest("hex"), email],
      ),
    );
    await page
      .context()
      .addCookies([{ name: "provisioning_session", value: token, url: config.portalOrigin }]);
  }

  test.beforeAll(async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);
    await seedGrants(
      config,
      [courseId, emptyCourseId].map((id) => ({
        courseId: id,
        teacherEmail,
        teacherSisUserId: "portal-ui-teacher",
        tenantId: `ui-tenant-${id}`,
        kbId: `ui-kb-${id}`,
        dsId: `ui-ds-${id}`,
        ltiContextId: `portal-ui-${id}`,
        courseName: `UI Course ${id}`,
        courseCode: `UI-${id}`,
      })),
    );
    await withClient(config.provisioningDbUrl, async (client) => {
      await client.query(
        "INSERT INTO portal_admin_allowlist (email) VALUES ($1) ON CONFLICT (email) DO UPDATE SET enabled = true",
        [adminEmail],
      );
      for (const id of [courseId, emptyCourseId]) {
        await client.query(
          "INSERT INTO course_teachers (course_id, teacher_email, status) VALUES ($1, $2, 'active') ON CONFLICT (course_id, teacher_email) DO UPDATE SET status = 'active'",
          [id, teacherEmail],
        );
        await client.query("DELETE FROM roster_sync_log WHERE course_id = $1", [id]);
        await client.query("DELETE FROM enrollments WHERE course_id = $1", [id]);
      }
      await client.query(
        "INSERT INTO roster_sync_log (course_id, status, run_at) VALUES ($1, 'success', now() - interval '1 hour')",
        [courseId],
      );
      await client.query(
        "INSERT INTO roster_sync_log (course_id, status, error) VALUES ($1, 'partial', $2)",
        [courseId, diagnostic],
      );
      await client.query(
        "INSERT INTO enrollments (course_id, student_sis_user_id, student_email, status) VALUES ($1, 'UI-STUDENT', $2, 'active')",
        [courseId, studentEmail],
      );
    });
    portal = await startPortal(config);
  });

  test.afterAll(async () => {
    if (portal) await stopProcess(portal);
  });

  test("anonymous detail actually reaches the API and renders its 401", async ({ page }) => {
    const api = page.waitForResponse(portalUrl(config, `/api/admin/courses/${courseId}`));
    const response = await page.goto(portalUrl(config, `/admin/courses/${courseId}`));
    expect(response?.status()).toBe(200);
    expect((await api).status()).toBe(401);
    await expect(
      page.getByText("登录已失效。请回到 Canvas 重新进入供给门户。", { exact: true }),
    ).toBeVisible({ timeout: UI_BOOT_TIMEOUT_MS });
    await expect(page.getByText(/网络异常/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /重试/ })).toBeVisible();
  });

  test("admin detail succeeds on hard navigation, reload and client navigation", async ({
    page,
  }) => {
    await signIn(page, adminEmail);
    await page.goto(portalUrl(config, `/admin/courses/${courseId}`));
    const heading = page.getByRole("heading", { name: `UI Course ${courseId}`, exact: true });
    await expect(heading).toBeVisible({ timeout: UI_BOOT_TIMEOUT_MS });
    await expect(page.getByText("无法加载课程诊断", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(heading).toBeVisible();
    await page.goto(portalUrl(config, `/admin/courses/${emptyCourseId}`));
    await expect(
      page.getByRole("heading", { name: `UI Course ${emptyCourseId}`, exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "返回课程列表", exact: true }).click();
    await expect(page.locator("article").first()).toBeVisible();
    const link = page.locator(`a[href="${portalPath(config, `/admin/courses/${courseId}`)}"]`);
    while ((await link.count()) === 0) {
      await page.getByRole("button", { name: "下一页", exact: true }).click();
      await expect(page.locator("article").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
    }
    await link.click();
    await expect(heading).toBeVisible();
    await expect(page.getByText("无法加载课程诊断", { exact: true })).toHaveCount(0);
  });

  test("teacher session does not grant admin access", async ({ page }) => {
    await signIn(page, teacherEmail);
    await page.goto(portalUrl(config, `/admin/courses/${courseId}`));
    await expect(page.getByText("当前 Canvas 邮箱没有管理员权限。", { exact: true })).toBeVisible({
      timeout: UI_BOOT_TIMEOUT_MS,
    });
  });

  test("mobile course rows retain all five statuses without horizontal overflow", async ({
    page,
  }) => {
    await signIn(page, teacherEmail);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(portalUrl(config, "/courses"));
    const card = page.locator(`#course-${courseId}`);
    await card.scrollIntoViewIfNeeded();
    // The whole card stays within one phone screen, with a little slack for
    // font/wrapping differences, instead of overflowing it.
    await expect(card).toBeInViewport({ ratio: 0.95 });
    const group = card.getByRole("group", { name: "课程状态" });
    for (const label of ["我的授权", "课程空间", "内容同步", "成员同步", "同步控制"]) {
      await expect(group.getByText(label, { exact: true })).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await expect(card.getByRole("button", { name: "撤销授权", exact: true })).toBeVisible();
  });

  test("a delayed course response has visible loading before a real empty state", async ({
    page,
  }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/courses", async (route) => {
      await held;
      await route.fulfill({
        json: { courses: [], canvasConnection: "available", resumedCourseId: null },
      });
    });
    try {
      await page.goto(portalUrl(config, "/courses"), { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("status")).toContainText("正在加载页面", {
        timeout: UI_BOOT_TIMEOUT_MS,
      });
      await expect(page.getByText("暂无课程。", { exact: true })).toHaveCount(0);
    } finally {
      release();
    }
    await expect(page.getByText("暂无课程。", { exact: true })).toBeVisible();
  });

  test("a 320px roster scrolls its table locally without page overflow", async ({ page }) => {
    await signIn(page, teacherEmail);
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(portalUrl(config, `/courses/${courseId}/roster`));
    await expect(page.getByText(studentEmail, { exact: true })).toBeVisible({
      timeout: UI_BOOT_TIMEOUT_MS,
    });
    const scroller = page.getByRole("region", { name: "成员快照表格" });
    const scrolled = await scroller.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
      return element.scrollLeft;
    });
    expect(scrolled).toBeGreaterThan(0);
    await expectNoHorizontalOverflow(page);
  });

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
    { width: 720, height: 360 },
  ]) {
    test(`course guide stays isolated and usable at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await signIn(page, teacherEmail);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(portalUrl(config, `/courses?guide-check=1#course-${courseId}`));
      const card = page.locator(`#course-${courseId}`);
      await expect(card).toBeVisible({ timeout: UI_BOOT_TIMEOUT_MS });
      const original = await card.elementHandle();
      if (!original) throw new Error("Live course card is missing");
      const text = await card.innerText();
      const url = page.url();
      const courseRequests: string[] = [];
      page.on("request", (request) => {
        // The shell may finish its own session request. Track the operations
        // the guide must never perform, not unrelated background traffic.
        if (/\/api\/(courses|authorize|auth\/canvas)(\/|\?|$)/.test(request.url()))
          courseRequests.push(request.url());
      });
      const statusHelp = page.getByRole("button", { name: "课程状态说明", exact: true });
      await statusHelp.click();
      const definitions = page.getByRole("dialog", { name: "课程状态说明", exact: true });
      for (const label of ["我的授权", "课程空间", "内容同步", "成员同步", "同步控制"]) {
        await expect(definitions.getByText(label, { exact: true })).toBeVisible();
      }
      await page.keyboard.press("Escape");
      await expect(definitions).toHaveCount(0);
      await expect(statusHelp).toBeFocused();
      const trigger = card.getByRole("button", { name: /操作说明/ });
      await trigger.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toHaveAccessibleName("Canvas 中课程不可见");
      await expect(dialog.getByRole("button", { name: "查看示例" })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: "关闭操作说明" })).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(dialog.getByRole("button", { name: "关闭操作说明" })).toBeFocused();
      const topics = [
        ["授权课程说明", "授权一门课程", "查看示例"],
        ["连接与课程恢复", "重新连接并恢复课程", "查看示例"],
        ["暂停同步说明", "暂停课程同步", "查看示例"],
        ["恢复同步说明", "恢复课程同步", "查看示例"],
        ["内容同步说明", "重新同步课程内容", "查看示例"],
        ["成员快照说明", "查看只读成员快照", "查看示例"],
        ["撤销后的权限与空间", "还有其他教师时撤销授权", "还有其他教师时撤销授权示例"],
        ["撤销后的权限与空间", "最后一位教师撤销授权", "最后一位教师撤销授权示例"],
      ];
      const exit = dialog.getByRole("button", { name: "退出指引" });
      const bubble = exit.locator("..");
      for (const [index, [topic, title, example]] of topics.entries()) {
        if (index < topics.length - 1) {
          await dialog.getByText("其他说明", { exact: true }).click();
          await dialog.getByRole("button", { name: topic, exact: true }).click();
        }
        await expect(dialog).toHaveAccessibleName(topic);
        await dialog.getByRole("button", { name: example, exact: true }).click();
        await expect(dialog).toHaveAccessibleName(title);
        await expect(dialog.getByRole("button", { name: "重新播放" })).toBeFocused();
        await expect(dialog.getByRole("button", { name: "下一步" })).toHaveCount(0);
        const box = await bubble.boundingBox();
        expect(box).not.toBeNull();
        if (!box) throw new Error("Guide bubble has no bounds");
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        await expectNoHorizontalOverflow(page);
        await dialog.getByRole("button", { name: "返回说明" }).click();
        await expect(dialog).toHaveAccessibleName(topic);
        await expect(dialog.getByRole("button", { name: example, exact: true })).toBeFocused();
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      expect(await card.evaluate((element, before) => element === before, original)).toBe(true);
      expect(await card.innerText()).toBe(text);
      expect(page.url()).toBe(url);
      expect(courseRequests).toEqual([]);
      await trigger.click();
      await expect(dialog).toHaveAccessibleName("Canvas 中课程不可见");
      await dialog.getByRole("button", { name: "关闭操作说明" }).click();
      await expect(dialog).toHaveCount(0);
    });
  }

  test("course guide first-connection help works without course cards", async ({ page }) => {
    await signIn(page, "portal-ui-new-teacher@example.edu");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(portalUrl(config, "/courses"));
    const trigger = page.getByRole("button", { name: "Canvas 连接说明" });
    await expect(trigger).toBeVisible({ timeout: UI_BOOT_TIMEOUT_MS });
    await expect(page.locator("article")).toHaveCount(0);
    const requests: string[] = [];
    page.on("request", (request) => {
      if (/\/api\/(courses|authorize|auth\/canvas)(\/|\?|$)/.test(request.url()))
        requests.push(request.url());
    });
    const url = page.url();
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAccessibleName("首次连接 Canvas");
    await expect(dialog.getByRole("button", { name: "查看示例" })).toBeFocused();
    await dialog.getByRole("button", { name: "查看示例" }).click();
    await expect(dialog.getByRole("button", { name: "重新播放" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(page.locator("article")).toHaveCount(0);
    expect(page.url()).toBe(url);
    expect(requests).toEqual([]);
  });

  test("course guide cancels paused playback and reopens the current help topic", async ({
    page,
  }) => {
    await signIn(page, teacherEmail);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(portalUrl(config, "/courses"));
    const trigger = page.locator(`#course-${courseId}`).getByRole("button", { name: /操作说明/ });
    await expect(trigger).toBeEnabled({ timeout: UI_BOOT_TIMEOUT_MS });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("其他说明", { exact: true }).click();
    await dialog.getByRole("button", { name: "授权课程说明", exact: true }).click();
    await dialog.getByRole("button", { name: "查看示例", exact: true }).click();
    const primary = dialog.getByRole("button", { name: "演示中…", exact: true });
    await expect(primary).toHaveAttribute("aria-disabled", "true");
    await expect(primary).toBeFocused();
    // The bubble is deliberately moving. Keyboard input exercises the repeat
    // guard immediately instead of waiting for Playwright's mouse stability.
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveAccessibleName("授权一门课程");
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "暂停演示" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: "已暂停" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await trigger.click();
    await expect(dialog).toHaveAccessibleName("Canvas 中课程不可见");
    await dialog.getByRole("button", { name: "关闭操作说明" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("roster keeps latest partial separate from success and redacts teacher diagnostics at the API", async ({
    page,
  }) => {
    await signIn(page, teacherEmail);
    await page.goto(portalUrl(config, `/courses/${courseId}/roster`));
    await expect(page.getByText("部分成员未同步", { exact: true })).toBeVisible({
      timeout: UI_BOOT_TIMEOUT_MS,
    });
    await expect(page.getByText(studentEmail, { exact: true })).toBeVisible();
    await expect(page.getByText("尚无成功快照", { exact: true })).toHaveCount(0);
    const teacher = await page.request.get(portalUrl(config, `/api/courses/${courseId}/roster`));
    expect(teacher.status()).toBe(200);
    expect(await teacher.json()).toMatchObject({
      latestSyncStatus: "partial",
      latestError: null,
      lastSuccessfulSyncAt: expect.any(String),
      activeCount: 1,
    });
    await expect(page.getByText(diagnostic, { exact: true })).toHaveCount(0);
    await signIn(page, adminEmail);
    const response = await page.request.get(
      portalUrl(config, `/api/admin/courses/${courseId}/roster`),
    );
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({
      latestSyncStatus: "partial",
      latestError: diagnostic,
    });
    await page.goto(portalUrl(config, `/admin/courses/${courseId}/roster`));
    await expect(page.getByText(diagnostic, { exact: true })).toBeVisible();
    await expect(page.getByText("部分成员未同步", { exact: true })).toBeVisible();
  });

  test("a never-synced roster has no search advice or inert pagination", async ({ page }) => {
    await signIn(page, teacherEmail);
    await page.goto(portalUrl(config, `/courses/${emptyCourseId}/roster`));
    const emptyState = page.getByText("尚无成员同步记录，请返回课程查看同步状态。", {
      exact: true,
    });
    await expect(emptyState).toBeVisible({ timeout: UI_BOOT_TIMEOUT_MS });
    await expect(page.getByRole("navigation", { name: "成员分页" })).toHaveCount(0);
    await page.getByLabel("按 SIS ID 或邮箱搜索").fill("missing");
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await expect(
      page.getByText("没有符合条件的在读成员。请尝试调整搜索条件。", { exact: true }),
    ).toBeVisible();
  });
});
