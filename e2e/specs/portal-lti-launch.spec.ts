import { expect, type Page, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { portalPath, portalUrl, resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { configureCanvasLogin, seedCanvas } from "../harness/fake-control";
import {
  countPortalSessions,
  readConsent,
  readLatestOauthTransaction,
  readLtiPortalSession,
  readPortalSessionById,
} from "../harness/provisioning-seed";

const config = resolveConfig();

/**
 * The portal's own LTI 1.3 launch: the fake Canvas user
 * navigation placement initiates OIDC, the fake authorize_redirect issues the
 * id_token, and the portal bridges the verified launch onto a portal session.
 * Two course-center branches: no Canvas credential (first-time connect prompt)
 * and a durable token from a prior OAuth authorization (full list).
 */
test.describe
  .serial("portal LTI launch", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });
    const teacher = {
      name: "沈岚",
      email: "shenlan@sjtu.edu.cn",
      loginId: "shenlan",
      sisUserId: "25510999",
    };

    /** A second Canvas identity for the browser-switch contract. */
    const secondTeacher = {
      name: "陆川",
      email: "luchuan@sjtu.edu.cn",
      loginId: "luchuan",
      sisUserId: "25511000",
    };

    let portal: ProcessHandle | undefined;
    let teacherCanvasId: number;
    let secondTeacherCanvasId: number;
    let courseId: number;

    test.beforeAll(async () => {
      test.setTimeout(SPEC_TIMEOUT_MS);
      portal = await startPortal(config);
      const seed = await seedCanvas(config, {
        users: [teacher, secondTeacher],
        courses: [
          {
            key: "lti-a",
            name: "人工智能导论",
            code: "LTI-AI",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
        ],
      });
      teacherCanvasId = seed.users[0].id;
      secondTeacherCanvasId = seed.users[1].id;
      courseId = seed.courses[0].id;
      await configureCanvasLogin(config, teacherCanvasId);
    });

    test.afterAll(async () => {
      if (portal) await stopProcess(portal);
    });

    /**
     * Drive the whole OIDC chain by opening the fake user navigation
     * placement: it auto-submits the login initiation, the portal redirects
     * to the fake authorize_redirect, which form_posts the id_token back.
     */
    async function launchFromCanvas(page: Page, legacy = false): Promise<void> {
      const suffix = legacy ? "?deployment=legacy" : "";
      await page.goto(`${config.canvasBaseUrl}/user-navigation/portal${suffix}`);
      await page.waitForURL(
        (url) =>
          url.origin === config.portalOrigin && url.pathname === portalPath(config, "/courses"),
        { timeout: 60_000 },
      );
    }

    test("launch establishes a portal session and shows the first-time branch", async ({
      page,
    }) => {
      await launchFromCanvas(page);

      // No Canvas credential yet: the course center is reachable but
      // read-only, with the first-time connect prompt instead of the OAuth
      // redirect.
      await expect(
        page.locator(`a[href="${portalPath(config, "/api/auth/canvas/start")}"]`),
      ).toBeVisible({
        timeout: 45_000,
      });
      await expect(page.getByText("暂无课程。")).toBeVisible();

      const session = await readLtiPortalSession(config, teacher.email);
      expect(session).not.toBeNull();
      // canvas_user_id stays in the numeric Canvas id space via the
      // $Canvas.user.id custom field; sis and sub are captured for audit.
      expect(session?.canvas_user_id).toBe(String(teacherCanvasId));
      expect(session?.sis_user_id).toBe(teacher.sisUserId);
      expect(session?.lti_sub).toBe(`fake-lti-sub-${teacherCanvasId}`);
      expect(session?.display_name).toBe(teacher.name);
    });

    test("legacy Canvas builds without a deployment field still launch", async ({ page }) => {
      await launchFromCanvas(page, true);

      await expect(
        page.locator(`a[href="${portalPath(config, "/api/auth/canvas/start")}"]`),
      ).toBeVisible({
        timeout: 45_000,
      });
    });

    test("an OAuth start inside an LTI session binds the credential without replacing it", async ({
      page,
    }) => {
      await configureCanvasLogin(config, teacherCanvasId);
      await launchFromCanvas(page);
      const session = await readLtiPortalSession(config, teacher.email);
      expect(session).not.toBeNull();
      const sessionsBefore = await countPortalSessions(config, teacher.email);

      // The course center's connect/reconnect link starts OAuth from the LTI
      // session; the callback must bind the credential to that session
      // instead of minting a new top-level one.
      await page.goto(portalUrl(config, `/api/auth/canvas/start?courseId=${courseId}`));
      await page.waitForURL(
        (url) =>
          url.origin === config.portalOrigin && url.pathname === portalPath(config, "/courses"),
        { timeout: 60_000 },
      );

      const after = await readLtiPortalSession(config, teacher.email);
      expect(after?.id).toBe(session?.id);
      await expect(countPortalSessions(config, teacher.email)).resolves.toBe(sessionsBefore);
      const transaction = await readLatestOauthTransaction(config);
      expect(transaction?.session_id).toBe(session?.id);
      expect(transaction?.canvas_user_id).toBe(String(teacherCanvasId));
      expect(transaction?.authorized_at).not.toBeNull();

      async function expectConnected() {
        const response = await page.request.get(portalUrl(config, "/api/courses"));
        expect(response.status()).toBe(200);
        expect(await response.json()).toMatchObject({
          canvasConnection: "available",
          courses: expect.arrayContaining([
            expect.objectContaining({ courseId, canvasVisible: true }),
          ]),
        });
      }

      await page.reload({ waitUntil: "domcontentloaded" });
      await expectConnected();
      await launchFromCanvas(page);
      const replacement = await readLtiPortalSession(config, teacher.email);
      expect(replacement?.id).not.toBe(session?.id);
      await expect(readPortalSessionById(config, String(session?.id))).resolves.toBeNull();
      await expectConnected();
      await expect(readLatestOauthTransaction(config)).resolves.toMatchObject({
        id: transaction?.id,
        session_id: replacement?.id,
        completed_at: null,
      });
      await expect(readConsent(config, teacher.email, courseId)).resolves.toBeNull();
    });

    test("a launch with a durable token sees the full course center", async ({ browser }) => {
      // Establish the durable credential via OAuth plus course confirmation
      // first; the tokens row is keyed by email, so the subsequent LTI
      // session (a different portal session id) still resolves it.
      const page = await browser.newPage();
      await page.goto(portalUrl(config, "/api/auth/canvas/start"));
      await page.waitForURL((url) => url.pathname === portalPath(config, "/courses"), {
        timeout: 60_000,
      });
      await page.getByRole("button", { name: "授权课程" }).click();
      const confirm = page.getByRole("button", { name: "确认授权" });
      await expect(confirm).toBeVisible({ timeout: 45_000 });
      await confirm.click();
      await expect(page.getByText("授权请求已接受。")).toBeVisible({ timeout: 45_000 });
      await page.close();

      // Launch in a fresh context: a second full course-center load in the
      // same page exhausts Chromium's dev-mode request budget (see the
      // roster-sweep spec), while a fresh context behaves like a first load.
      const context = await browser.newContext();
      const launchPage = await context.newPage();
      await launchFromCanvas(launchPage);

      await expect(launchPage.getByText("人工智能导论")).toBeVisible({ timeout: 60_000 });
      await expect(
        launchPage.locator(`a[href="${portalPath(config, "/api/auth/canvas/start")}"]`),
      ).toHaveCount(0);
      await context.close();
    });

    test("the JWKS endpoint publishes the tool key", async () => {
      const response = await fetch(portalUrl(config, "/api/lti/jwks"));
      expect(response.status).toBe(200);
      const body = (await response.json()) as { keys: Array<{ kid: string; kty: string }> };
      expect(body.keys[0]).toMatchObject({ kid: "main", kty: "RSA", alg: "RS256", use: "sig" });
    });

    test("switching Canvas identity replaces the previous portal session", async ({ page }) => {
      await launchFromCanvas(page);
      const first = await readLtiPortalSession(config, teacher.email);
      expect(first).not.toBeNull();

      await configureCanvasLogin(config, secondTeacherCanvasId);
      await launchFromCanvas(page);

      const second = await readLtiPortalSession(config, secondTeacher.email);
      expect(second).not.toBeNull();
      expect(second?.id).not.toBe(first?.id);
      await expect(readPortalSessionById(config, String(first?.id))).resolves.toBeNull();
    });
  });
