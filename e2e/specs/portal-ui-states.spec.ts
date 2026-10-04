import { type Browser, chromium, expect, type Page, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { resolveConfig, SPEC_TIMEOUT_MS, UI_BOOT_TIMEOUT_MS } from "../harness/config";
import { type ProcessHandle, stopProcess } from "../harness/exec";

const config = resolveConfig();

/**
 * The admin course detail's page-level failure state. It needs a real page for
 * two reasons the unit tests cannot reach: the resource fetches during SSR,
 * where no route mock reaches it, and the route module itself has to load (a
 * `[courseId].tsx` file next to the `[courseId]/` directory left the route
 * blank in every build). Every other dead-end and copy decision is covered by
 * the unit tests next to the routes.
 */
test.describe("portal page states", () => {
  test.describe.configure({ timeout: SPEC_TIMEOUT_MS });

  let portal: ProcessHandle | undefined;
  let browser: Browser;
  /** Pages opened by the current test; closed with it so mocks cannot leak. */
  let pages: Page[] = [];

  test.beforeAll(async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);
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

  test("the admin course detail renders its refusal instead of failing to render", async () => {
    const page = await browser.newPage();
    pages.push(page);
    // No session: the real endpoint answers 401, and that response is fetched
    // during SSR, where no route mock can reach it.
    const response = await page.goto(`${config.portalOrigin}/admin/courses/901`, {
      waitUntil: "domcontentloaded",
    });

    expect(response?.status()).toBe(200);
    await expect(page.getByText("无法加载课程诊断", { exact: true })).toBeVisible({
      timeout: UI_BOOT_TIMEOUT_MS,
    });
    // The reason is the endpoint's: an anonymous request is refused, while dev
    // mode can also lose the SSR-side fetch before it reaches the endpoint.
    await expect(page.locator(".alert--danger")).toContainText(/登录已失效|网络异常/);
    await expect(page.getByRole("button", { name: /重试/ })).toBeVisible();
  });
});
