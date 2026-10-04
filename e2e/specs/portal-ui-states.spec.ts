import { createHash, randomUUID } from "node:crypto";
import { type Browser, chromium, expect, type Page, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { resolveConfig, SPEC_TIMEOUT_MS, UI_BOOT_TIMEOUT_MS } from "../harness/config";
import { withClient } from "../harness/db";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { seedGrants } from "../harness/provisioning-seed";

const config = resolveConfig();
const courseId = 990901;
const emptyCourseId = 990902;
const adminEmail = "portal-ui-admin@example.edu";
const teacherEmail = "portal-ui-teacher@example.edu";
const diagnostic = "internal roster diagnostic sentinel";

// Real routes, session lookup and PostgreSQL projections. Only the slow-load
// case intercepts HTTP; it still exercises the application's root Suspense.
test.describe("portal page states", () => {
  test.describe.configure({ timeout: SPEC_TIMEOUT_MS });

  let portal: ProcessHandle | undefined;
  let browser: Browser;
  let pages: Page[] = [];

  async function newPage(email?: string): Promise<Page> {
    const page = await browser.newPage();
    pages.push(page);
    if (email) {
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
    return page;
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
        "INSERT INTO enrollments (course_id, student_sis_user_id, student_email, status) VALUES ($1, 'UI-STUDENT', 'ui-student@example.edu', 'active')",
        [courseId],
      );
    });
    portal = await startPortal(config);
    browser = await chromium.launch();
  });

  test.afterEach(async () => {
    await Promise.all(pages.map((page) => page.close()));
    pages = [];
  });

  test.afterAll(async () => {
    await browser?.close();
    if (portal) await stopProcess(portal);
  });

  test("anonymous detail actually reaches the API and renders its 401", async () => {
    const page = await newPage();
    const api = page.waitForResponse(`${config.portalOrigin}/api/admin/courses/${courseId}`);
    const response = await page.goto(`${config.portalOrigin}/admin/courses/${courseId}`);
    expect(response?.status()).toBe(200);
    expect((await api).status()).toBe(401);
    await expect(
      page.getByText("登录已失效。请回到 Canvas 重新进入供给门户。", { exact: true }),
    ).toBeVisible({ timeout: UI_BOOT_TIMEOUT_MS });
    await expect(page.getByText(/网络异常/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /重试/ })).toBeVisible();
  });

  test("admin detail succeeds on hard navigation, reload and client navigation", async () => {
    const page = await newPage(adminEmail);
    await page.goto(`${config.portalOrigin}/admin/courses/${courseId}`);
    const heading = page.getByRole("heading", { name: `UI Course ${courseId}`, exact: true });
    await expect(heading).toBeVisible({ timeout: UI_BOOT_TIMEOUT_MS });
    await expect(page.getByText("无法加载课程诊断", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(heading).toBeVisible();
    await page.goto(`${config.portalOrigin}/admin/courses/${emptyCourseId}`);
    await expect(
      page.getByRole("heading", { name: `UI Course ${emptyCourseId}`, exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "返回课程列表", exact: true }).click();
    await expect(page.locator("article").first()).toBeVisible();
    const link = page.locator(`a[href="/admin/courses/${courseId}"]`);
    while ((await link.count()) === 0) {
      await page.getByRole("button", { name: "下一页", exact: true }).click();
      await expect(page.locator("article").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
    }
    await link.click();
    await expect(heading).toBeVisible();
    await expect(page.getByText("无法加载课程诊断", { exact: true })).toHaveCount(0);
  });

  test("teacher session does not grant admin access", async () => {
    const page = await newPage(teacherEmail);
    await page.goto(`${config.portalOrigin}/admin/courses/${courseId}`);
    await expect(page.getByText("当前 Canvas 邮箱没有管理员权限。", { exact: true })).toBeVisible({
      timeout: UI_BOOT_TIMEOUT_MS,
    });
  });

  test("a delayed course response has visible loading before a real empty state", async () => {
    const page = await newPage();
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
      await page.goto(`${config.portalOrigin}/courses`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("status")).toContainText("正在加载页面", {
        timeout: UI_BOOT_TIMEOUT_MS,
      });
      await expect(page.getByText("暂无课程。", { exact: true })).toHaveCount(0);
    } finally {
      release();
    }
    await expect(page.getByText("暂无课程。", { exact: true })).toBeVisible();
  });

  test("roster keeps latest partial separate from success and redacts teacher diagnostics at the API", async () => {
    const page = await newPage(teacherEmail);
    await page.goto(`${config.portalOrigin}/courses/${courseId}/roster`);
    await expect(page.getByText("部分成员未同步", { exact: true })).toBeVisible({
      timeout: UI_BOOT_TIMEOUT_MS,
    });
    await expect(page.locator(".alert--warning")).toContainText("部分成员未同步");
    await expect(page.getByText("ui-student@example.edu", { exact: true })).toBeVisible();
    await expect(page.getByText("尚无成功快照", { exact: true })).toHaveCount(0);
    const teacher = await page.request.get(`${config.portalOrigin}/api/courses/${courseId}/roster`);
    expect(teacher.status()).toBe(200);
    expect(await teacher.json()).toMatchObject({
      latestSyncStatus: "partial",
      latestError: null,
      lastSuccessfulSyncAt: expect.any(String),
      activeCount: 1,
    });
    await expect(page.getByText(diagnostic, { exact: true })).toHaveCount(0);
    const admin = await newPage(adminEmail);
    const response = await admin.request.get(
      `${config.portalOrigin}/api/admin/courses/${courseId}/roster`,
    );
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({
      latestSyncStatus: "partial",
      latestError: diagnostic,
    });
    await admin.goto(`${config.portalOrigin}/admin/courses/${courseId}/roster`);
    await expect(admin.getByText(diagnostic, { exact: true })).toBeVisible();
    await expect(admin.locator(".alert--warning")).toContainText("部分成员未同步");
  });

  test("a never-synced roster has no search advice or inert pagination", async () => {
    const page = await newPage(teacherEmail);
    await page.goto(`${config.portalOrigin}/courses/${emptyCourseId}/roster`);
    await expect(
      page.getByText("尚无成员同步记录，请返回课程查看同步状态。", { exact: true }),
    ).toBeVisible({ timeout: UI_BOOT_TIMEOUT_MS });
    await expect(page.getByRole("navigation", { name: "成员分页" })).toHaveCount(0);
    await page.getByLabel("按 SIS ID 或邮箱搜索").fill("missing");
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await expect(
      page.getByText("没有符合条件的在读成员。请尝试调整搜索条件。", { exact: true }),
    ).toBeVisible();
  });
});
