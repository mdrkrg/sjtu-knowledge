import { expect, type Page, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { portalPath, portalUrl, resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import {
  E2E_KB_EMBEDDING_MODEL_ID,
  E2E_KB_SUMMARY_MODEL_ID,
  runDaemonOnce,
} from "../harness/daemon";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { configureCanvasLogin, seedCanvas } from "../harness/fake-control";
import {
  listDlqForCourse,
  listRosterLogs,
  readConsent,
  readCourseTeacher,
  readGrant,
} from "../harness/provisioning-seed";
import {
  clearWeknoraRequests,
  createWeknoraUser,
  getWeknoraState,
  listWeknoraRequests,
} from "../harness/weknora-fixture";

const config = resolveConfig();

/**
 * Teacher OAuth login in the portal, per-course consent, and daemon
 * provisioning convergence against both fakes. The portal boots its own dev
 * server on the fixed portal port; tests within the describe run serially
 * because they share the seeded Canvas world and the daemon database.
 */
test.describe
  .serial("teacher consent and provisioning", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });
    const teacher = {
      name: "王岩",
      email: "wangyan@sjtu.edu.cn",
      loginId: "wangyan",
      sisUserId: "25510001",
    };
    const teacherNoSis = {
      name: "李无号",
      email: "linosis@sjtu.edu.cn",
      loginId: "linosis",
    };
    const teacherCollision = {
      name: "赵占位",
      email: "zhaocollide@sjtu.edu.cn",
      loginId: "zhaocollide",
      sisUserId: "25510003",
    };
    const synthetic = (sisUserId: string) => `${sisUserId}@users.lti.invalid`;

    let portal: ProcessHandle | undefined;
    type SeededCourse = {
      id: number;
      name: string;
      code: string;
      sisCourseId: string | null;
      ltiContextId: string | null;
    };
    let courseA: SeededCourse;
    let courseB: SeededCourse;
    let courseNoSis: SeededCourse;
    let courseCollision: SeededCourse;
    let teacherNoSisCanvasId: number;
    let teacherCollisionCanvasId: number;

    test.beforeAll(async () => {
      test.setTimeout(SPEC_TIMEOUT_MS);
      portal = await startPortal(config);
      const seed = await seedCanvas(config, {
        users: [teacher, teacherNoSis, teacherCollision],
        courses: [
          {
            key: "t1-a",
            name: "高等数学 A",
            code: "T1-MA",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
          {
            key: "t1-b",
            name: "线性代数 B",
            code: "T1-LA",
            // Keep the SIS id distinct from the course code so the assertion
            // proves the daemon uses sisCourseId, not courseCode.
            sisCourseId: "SIS-T1-LA",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
          {
            key: "t1-c",
            name: "复变函数 C",
            code: "T1-CF",
            // A manually created course has no SIS id: the daemon must fall
            // back to the numeric Canvas marker in the workspace name.
            sisCourseId: null,
            teacherEmails: [teacherNoSis.email],
            studentEmails: [],
          },
          {
            key: "t1-d",
            name: "实变函数 D",
            code: "T1-RF",
            teacherEmails: [teacherCollision.email],
            studentEmails: [],
          },
        ],
      });
      const byKey = new Map(seed.courses.map((course) => [course.key, course]));
      const courseASeed = byKey.get("t1-a");
      const courseBSeed = byKey.get("t1-b");
      const courseCSeed = byKey.get("t1-c");
      const courseDSeed = byKey.get("t1-d");
      if (!courseASeed || !courseBSeed || !courseCSeed || !courseDSeed) {
        throw new Error("seed did not return every course");
      }
      courseA = { ...courseASeed, name: "高等数学 A" };
      courseB = { ...courseBSeed, name: "线性代数 B" };
      courseNoSis = { ...courseCSeed, name: "复变函数 C" };
      courseCollision = { ...courseDSeed, name: "实变函数 D" };
      teacherNoSisCanvasId = seed.users.find((user) => user.email === teacherNoSis.email)?.id ?? 0;
      teacherCollisionCanvasId =
        seed.users.find((user) => user.email === teacherCollision.email)?.id ?? 0;
      // The auto-consent user is fake-global state; earlier spec files may
      // have left it pointing at another teacher.
      await configureCanvasLogin(
        config,
        seed.users.find((user) => user.email === teacher.email)?.id ?? null,
      );
    });

    test.afterAll(async () => {
      if (portal) await stopProcess(portal);
    });

    /** OAuth round trip through the fake Canvas, landing on the course center. */
    async function login(page: Page, courseId?: number): Promise<void> {
      const query = courseId === undefined ? "" : `?courseId=${courseId}`;
      await page.goto(portalUrl(config, `/api/auth/canvas/start${query}`));
      await page.waitForURL((url) => url.pathname === portalPath(config, "/courses"), {
        timeout: 60_000,
      });
    }

    /** Drive the authorize dialog for one course and wait for acceptance. */
    async function authorizeCourse(page: Page, courseId: number): Promise<void> {
      await login(page, courseId);
      const confirm = page.getByRole("button", { name: "确认授权" });
      await expect(confirm).toBeVisible({ timeout: 45_000 });
      await confirm.click();
      await expect(page.getByText("授权请求已接受。")).toBeVisible({ timeout: 45_000 });
    }

    test("portal Canvas OAuth login lands on the course center", async ({ page }) => {
      await login(page);
      await expect(page.getByText(courseA.name)).toBeVisible();
      await expect(page.getByText(courseB.name)).toBeVisible();
    });

    test("confirming a course authorization writes consent and a pending grant", async ({
      page,
    }) => {
      await authorizeCourse(page, courseA.id);

      const consent = await readConsent(config, teacher.email, courseA.id);
      expect(consent).not.toBeNull();
      expect(consent?.policy_version).toBe("unversioned");

      const grant = await readGrant(config, courseA.id);
      expect(grant?.status).toBe("pending");
      expect(grant?.active_sync_teacher_email).toBe(teacher.email);
      // Consent-time SIS capture seeds the deterministic WeKnora account key.
      expect(grant?.active_sync_teacher_sis_user_id).toBe(teacher.sisUserId);

      const courseTeacher = await readCourseTeacher(config, courseA.id, teacher.email);
      expect(courseTeacher?.status).toBe("pending");
    });

    test("provision-pending converges the grant and provisions WeKnora", async ({ page }) => {
      await authorizeCourse(page, courseB.id);
      await clearWeknoraRequests(config);
      await runDaemonOnce(config, "provision-pending");

      const grant = await readGrant(config, courseB.id);
      expect(grant?.status).toBe("active");
      expect(String(grant?.tenant_id ?? "")).not.toBe("");
      expect(String(grant?.kb_id ?? "")).not.toBe("");
      expect(String(grant?.ds_id ?? "")).not.toBe("");
      expect(grant?.lti_context_id).toBe(courseB.ltiContextId);

      const tenantId = String(grant?.tenant_id);
      const requests = await listWeknoraRequests(config);
      expect(
        requests.some(
          (entry) =>
            entry.method === "POST" &&
            entry.path === "/api/v1/tenants" &&
            (entry.body as { name?: string }).name === `${courseB.name} ${courseB.sisCourseId}`,
        ),
      ).toBe(true);
      expect(
        requests.some(
          (entry) =>
            entry.method === "POST" &&
            entry.path === "/api/v1/system/admin/users/create" &&
            (entry.body as { username?: string; email?: string }).username === teacher.sisUserId &&
            (entry.body as { email?: string }).email === synthetic(teacher.sisUserId),
        ),
      ).toBe(true);
      expect(
        requests.some(
          (entry) =>
            entry.method === "POST" &&
            entry.path === `/api/v1/tenants/${tenantId}/members` &&
            (entry.body as { email?: string; role?: string }).role === "admin",
        ),
      ).toBe(true);

      expect(requests).toContainEqual(
        expect.objectContaining({
          method: "POST",
          path: "/api/v1/knowledge-bases",
          body: expect.objectContaining({
            name: courseB.name,
            description: `SIS 课程 ID ${courseB.sisCourseId} · Canvas 课程 #${courseB.id} · 课程代码 ${courseB.code}`,
            embedding_model_id: E2E_KB_EMBEDDING_MODEL_ID,
            summary_model_id: E2E_KB_SUMMARY_MODEL_ID,
          }),
        }),
      );

      const courseTeacher = await readCourseTeacher(config, courseB.id, teacher.email);
      expect(courseTeacher?.status).toBe("active");

      const state = await getWeknoraState(config);
      expect(state.memberships[tenantId]).toContainEqual(
        expect.objectContaining({ role: "admin", email: synthetic(teacher.sisUserId) }),
      );
    });

    test("re-running provision-pending is idempotent", async () => {
      const before = await getWeknoraState(config);
      const grantA = await readGrant(config, courseA.id);
      const grantB = await readGrant(config, courseB.id);
      await clearWeknoraRequests(config);

      await runDaemonOnce(config, "provision-pending");

      const after = await getWeknoraState(config);
      expect(after.tenants).toHaveLength(before.tenants.length);
      expect(after.users).toHaveLength(before.users.length);
      expect(after.memberships).toEqual(before.memberships);

      const requests = await listWeknoraRequests(config);
      expect(requests).toHaveLength(0);

      expect(await listDlqForCourse(config, courseA.id)).toHaveLength(0);
      expect(await listDlqForCourse(config, courseB.id)).toHaveLength(0);
      expect((await readGrant(config, courseA.id))?.tenant_id).toBe(grantA?.tenant_id);
      expect((await readGrant(config, courseB.id))?.tenant_id).toBe(grantB?.tenant_id);
    });

    test("a teacher without a SIS id converges as a partial roster log", async ({ page }) => {
      await configureCanvasLogin(config, teacherNoSisCanvasId);
      await authorizeCourse(page, courseNoSis.id);

      const pendingGrant = await readGrant(config, courseNoSis.id);
      expect(pendingGrant?.status).toBe("pending");
      expect(pendingGrant?.active_sync_teacher_sis_user_id).toBeNull();

      await clearWeknoraRequests(config);
      await runDaemonOnce(config, "provision-pending");
      const grant = await readGrant(config, courseNoSis.id);
      expect(grant?.status).toBe("active");

      const requests = await listWeknoraRequests(config);
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: "POST",
          path: "/api/v1/tenants",
          body: expect.objectContaining({
            name: `${courseNoSis.name}（Canvas #${courseNoSis.id}）`,
            description: `Canvas 课程 #${courseNoSis.id} · 课程代码 T1-CF`,
          }),
        }),
      );
      // The teacher cannot be keyed into WeKnora: membership stays deferred.
      expect((await readCourseTeacher(config, courseNoSis.id, teacherNoSis.email))?.status).toBe(
        "pending",
      );

      await runDaemonOnce(config, "roster-sweep");
      const logs = await listRosterLogs(config, courseNoSis.id);
      expect(logs[0]?.status).toBe("partial");
      expect(String(logs[0]?.error)).toContain("no sis user id");
    });

    test("a colliding username is a hard 409, not a misclaim", async ({ page }) => {
      // A real (non-synthetic) account already owns the teacher's username.
      await createWeknoraUser(config, {
        username: teacherCollision.sisUserId,
        email: "realowner@sjtu.edu.cn",
      });
      await configureCanvasLogin(config, teacherCollisionCanvasId);
      await authorizeCourse(page, courseCollision.id);
      await clearWeknoraRequests(config);

      await runDaemonOnce(config, "provision-pending");

      // Upstream pin: users/create conflicts instead of claiming the
      // existing account, the step lands in the dlq, and the grant errors.
      const grant = await readGrant(config, courseCollision.id);
      expect(grant?.status).toBe("error");
      expect(String(grant?.last_sync_error)).toContain("conflicting existing identities");

      const dlq = await listDlqForCourse(config, courseCollision.id);
      expect(dlq[0]?.operation).toBe("add_teacher_member");

      const state = await getWeknoraState(config);
      expect(
        state.users.filter((user) => user.email === synthetic(teacherCollision.sisUserId)),
      ).toHaveLength(0);
      const owner = state.users.filter((user) => user.email === "realowner@sjtu.edu.cn");
      expect(owner).toHaveLength(1);
      const tenantId = String(grant?.tenant_id);
      expect(state.memberships[tenantId] ?? []).toHaveLength(0);
    });
  });
