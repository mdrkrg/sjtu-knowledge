import { chromium, expect, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import {
  portalPath,
  portalUrl,
  resolveConfig,
  SPEC_TIMEOUT_MS,
  UI_BOOT_TIMEOUT_MS,
  webPath,
  webUrl,
} from "../harness/config";
import { runDaemonOnce } from "../harness/daemon";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { configureCanvasLogin, dropCanvasEnrollments, seedCanvas } from "../harness/fake-control";
import {
  insertEnrollment,
  listRosterLogs,
  readEnrollment,
  readGrant,
} from "../harness/provisioning-seed";
import {
  clearWeknoraRequests,
  getWeknoraState,
  listWeknoraRequests,
  mintWeknoraTicket,
} from "../harness/weknora-fixture";

const config = resolveConfig();

/**
 * Roster sweep convergence. The teacher authorizes three courses in the
 * portal, provisioning makes them active, and the daemon's roster-sweep
 * run-once command converges students into WeKnora and the local roster.
 */
test.describe
  .serial("roster sweep and student convergence", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });
    const teacher = {
      name: "陈静",
      email: "chenjing@sjtu.edu.cn",
      loginId: "chenjing",
      sisUserId: "25520001",
    };
    const student1 = {
      name: "张小满",
      email: "zhangxiaoman@sjtu.edu.cn",
      loginId: "zhangxm",
      sisUserId: "25520011",
    };
    const student2 = {
      name: "刘小河",
      email: "liuxiaohe@sjtu.edu.cn",
      loginId: "liuxh",
      sisUserId: "25520012",
    };
    const synthetic = (sisUserId: string) => `${sisUserId}@users.lti.invalid`;

    const noSisStudent1 = { name: "无号一", email: "nosis5@sjtu.edu.cn", loginId: "nosis5" };
    const noSisStudent2 = { name: "无号二", email: "nosis6@sjtu.edu.cn", loginId: "nosis6" };

    let portal: ProcessHandle | undefined;
    let courseA: { id: number; name: string; ltiContextId: string | null };
    let courseB: { id: number; name: string; ltiContextId: string | null };
    let courseNoSis: { id: number; name: string; ltiContextId: string | null };
    let tenantAId = "";

    test.beforeAll(async () => {
      test.setTimeout(SPEC_TIMEOUT_MS);
      portal = await startPortal(config);
      // One seed call: the fake resolves enrollment emails within a single
      // seed spec, so every user and course lives in the same call. Course C
      // carries students WITHOUT sis ids for the removal-safety case.
      const seed = await seedCanvas(config, {
        users: [teacher, student1, student2, noSisStudent1, noSisStudent2],
        courses: [
          {
            key: "t3-a",
            name: "线性代数",
            code: "T3-LA",
            teacherEmails: [teacher.email],
            studentEmails: [student1.email, student2.email],
          },
          {
            key: "t3-b",
            name: "概率论",
            code: "T3-PR",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
          {
            key: "t3-c",
            name: "数理统计",
            code: "T3-ST",
            teacherEmails: [teacher.email],
            studentEmails: [noSisStudent1.email, noSisStudent2.email],
          },
        ],
      });

      const byKey = new Map(seed.courses.map((course) => [course.key, course]));
      const a = byKey.get("t3-a");
      const b = byKey.get("t3-b");
      const noSis = byKey.get("t3-c");
      if (!a || !b || !noSis) throw new Error("seed did not return every course");
      courseA = { ...a, name: "线性代数" };
      courseB = { ...b, name: "概率论" };
      courseNoSis = { ...noSis, name: "数理统计" };
      // The auto-consent user is fake-global state; pin it to this spec's
      // teacher regardless of what earlier spec files left behind.
      await configureCanvasLogin(config, seed.users[0]?.id ?? null);

      // Authorize all three courses as the teacher, then provision once.
      // One UI login establishes the session; the per-course confirmations go
      // through the same-origin authorize API because a second full page
      // load of the dev-mode course center exhausts Chromium's request
      // budget (the unbundled module graph is thousands of requests).
      const browser = await chromium.launch();
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(portalUrl(config, "/api/auth/canvas/start"), { timeout: 60_000 });
      await page.waitForURL((url: URL) => url.pathname === portalPath(config, "/courses"), {
        timeout: 60_000,
      });
      for (const courseId of [courseA.id, courseB.id, courseNoSis.id]) {
        const response = await page.request.post(portalUrl(config, "/api/authorize/confirm"), {
          // The portal validates Origin on state-changing routes now that the
          // session cookie is SameSite=None; page.request omits it by default.
          headers: { origin: config.portalOrigin },
          data: { courseIds: [courseId], policyVersion: "2026-08" },
        });
        expect(response.status()).toBe(202);
      }
      await context.close();
      await browser.close();

      await runDaemonOnce(config, "provision-pending");
      const grant = await readGrant(config, courseA.id);
      expect(grant?.status).toBe("active");
      tenantAId = String(grant?.tenant_id);
    });

    test.afterAll(async () => {
      if (portal) await stopProcess(portal);
    });

    test("roster sweep enrolls roster students as viewers", async () => {
      await clearWeknoraRequests(config);
      await runDaemonOnce(config, "roster-sweep");

      for (const student of [student1, student2]) {
        const row = await readEnrollment(config, courseA.id, student.sisUserId);
        expect(row?.status).toBe("active");
        expect(String(row?.weknora_user_id ?? "")).not.toBe("");
      }

      const requests = await listWeknoraRequests(config);
      for (const student of [student1, student2]) {
        expect(
          requests.some(
            (entry) =>
              entry.method === "POST" &&
              entry.path === "/api/v1/system/admin/users/create" &&
              (entry.body as { username?: string }).username === student.sisUserId &&
              (entry.body as { email?: string }).email === synthetic(student.sisUserId),
          ),
        ).toBe(true);
        expect(
          requests.some(
            (entry) =>
              entry.method === "POST" &&
              entry.path === `/api/v1/tenants/${tenantAId}/members` &&
              (entry.body as { email?: string; role?: string }).role === "viewer",
          ),
        ).toBe(true);
      }

      const logs = await listRosterLogs(config, courseA.id);
      expect(logs[0]?.status).toBe("success");
    });

    test("a roster student lands in the course workspace as a viewer", async ({ page }) => {
      const row = await readEnrollment(config, courseA.id, student1.sisUserId);
      const userId = String(row?.weknora_user_id ?? "");
      expect(userId).not.toBe("");
      const ticket = await mintWeknoraTicket(config, {
        userId,
        contextId: courseA.ltiContextId,
      });
      await page.goto(webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}`));
      await page.waitForURL(
        (url) => url.pathname === webPath(config, "/") && !url.searchParams.has("lti_error"),
        {
          timeout: 20_000,
        },
      );

      const session = await page.request.get(webUrl(config, "/api/auth/session"));
      expect(session.status()).toBe(200);
      const payload = (await session.json()) as {
        data: { user: { username: string; email: string } };
      };
      expect(payload.data.user.username).toBe(student1.sisUserId);
      expect(payload.data.user.email).toBe(synthetic(student1.sisUserId));

      // The sweep granted viewer, not admin.
      const state = await getWeknoraState(config);
      expect(state.memberships[tenantAId]).toContainEqual(
        expect.objectContaining({ userId, role: "viewer" }),
      );
    });

    test("a student outside the routed course hits the roster-missing page", async ({ page }) => {
      // student1 is a member of tenant A only; course B routes to tenant B.
      const grantB = await readGrant(config, courseB.id);
      expect(grantB?.status).toBe("active");
      expect(String(grantB?.tenant_id)).not.toBe(tenantAId);
      const row = await readEnrollment(config, courseA.id, student1.sisUserId);
      const userId = String(row?.weknora_user_id ?? "");
      const ticket = await mintWeknoraTicket(config, {
        userId,
        contextId: courseB.ltiContextId,
      });
      await page.goto(webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}`));
      await page.waitForURL(
        (url) => url.searchParams.get("lti_error") === "lti_membership_missing",
        {
          timeout: 20_000,
        },
      );
      await expect(page.getByText("名单尚未同步，请稍后再试。")).toBeVisible({
        timeout: UI_BOOT_TIMEOUT_MS,
      });
    });

    test("a dropped student converges to left with a membership removal", async () => {
      await clearWeknoraRequests(config);
      await dropCanvasEnrollments(config, courseA.id, student2.email);

      await runDaemonOnce(config, "roster-sweep");

      const row = await readEnrollment(config, courseA.id, student2.sisUserId);
      expect(row?.status).toBe("left");
      const userId = String(row?.weknora_user_id ?? "");
      const requests = await listWeknoraRequests(config);
      expect(
        requests.some(
          (entry) =>
            entry.method === "DELETE" &&
            entry.path === `/api/v1/tenants/${tenantAId}/members/${userId}`,
        ),
      ).toBe(true);
    });

    test("a roster where every student lacks a SIS id is partial and removal-safe", async () => {
      // Simulate a converged roster from an earlier sweep; the current
      // Canvas roster carries no SIS ids at all.
      await insertEnrollment(config, {
        courseId: courseNoSis.id,
        studentSisUserId: "25529999",
        status: "active",
      });
      await clearWeknoraRequests(config);

      await runDaemonOnce(config, "roster-sweep");

      const logs = await listRosterLogs(config, courseNoSis.id);
      expect(logs[0]?.status).toBe("partial");
      expect(String(logs[0]?.error)).toContain("sis user id");

      // No mass revocation: the local row survives and no member was removed.
      expect((await readEnrollment(config, courseNoSis.id, "25529999"))?.status).toBe("active");
      const requests = await listWeknoraRequests(config);
      expect(requests.filter((entry) => entry.method === "DELETE")).toHaveLength(0);
    });
  });
