import { expect, type Page, test } from "@playwright/test";
import { startDevPortal } from "../dev/portal.ts";
import { withClient } from "../harness/db.ts";

// Never imports the destructive LTI rig setup. Separate compose project/volume and ports.
const sandboxEnv = {
  ...process.env,
  PORTAL_FAKE_PORT_BASE: "4700",
  PORTAL_FAKE_DB_PORT: "5547",
};
let sandbox: Awaited<ReturnType<typeof startDevPortal>>;
const startSandbox = () =>
  startDevPortal({ env: sandboxEnv, composeProject: "sjtu-portal-sandbox-test" });

test.beforeAll(async () => {
  sandbox = await startSandbox();
});

test.afterAll(async () => {
  await sandbox?.close();
});

async function readControlState(page: Page) {
  return (await (await page.request.get(`${sandbox.config.controlOrigin}/api/state`)).json()) as {
    ready: boolean;
    mode: string;
    job: { id: string; status: string; output: string } | null;
  };
}

async function runAction(page: Page, selector: string) {
  const prior = (await readControlState(page)).job?.id;
  const button = page.locator(selector);
  const group = button.locator("xpath=ancestor::*[contains(@class, 'fold-section')][1]");
  if (await group.count()) {
    const trigger = group.locator(".fold-trigger").first();
    if ((await trigger.getAttribute("aria-expanded")) === "false") await trigger.click();
  }
  await button.click();
  await expect
    .poll(
      async () => {
        const job = (await readControlState(page)).job;
        return job?.id !== prior ? job?.status : "old";
      },
      { timeout: 60_000 },
    )
    .toBe("succeeded");
  await expect(page.locator(selector)).toBeEnabled();
}

async function readGrant(courseId: number) {
  return withClient(
    sandbox.config.provisioningDbUrl,
    async (client) =>
      (await client.query("SELECT * FROM grants WHERE course_id = $1", [courseId])).rows[0],
  );
}

test("browser console starts and drives provisioning and gallery", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(sandbox.config.controlOrigin);
  page.on("dialog", (dialog) => {
    void dialog.accept();
  });
  await runAction(page, '[data-reset="interactive"]');
  await runAction(page, '[data-role="teacher"]');
  const portal = page.frameLocator("#portal");
  const connect = portal.locator('a[href="/api/auth/canvas/start"]');
  await expect(connect).toBeVisible({ timeout: 120_000 });
  await connect.click();
  await expect(portal.locator("#course-1")).toBeVisible({ timeout: 120_000 });
  await portal.locator("#course-1").getByRole("button", { name: "授权课程", exact: true }).click();
  await portal.getByRole("button", { name: "确认授权", exact: true }).click();
  await expect.poll(async () => (await readGrant(1))?.status).toBe("pending");
  await runAction(page, '[data-command="poll-once"]');
  expect((await readGrant(1)).status).toBe("active");
  await runAction(page, '[data-reset="gallery"]');
  expect((await readControlState(page)).mode).toBe("gallery");
  await expect(page.locator('[data-command="poll-once"]')).toBeDisabled();
  await runAction(page, '[data-role="teacher"]');
  await expect(portal.locator('[id^="course-"]').first()).toBeVisible({ timeout: 60_000 });
});
