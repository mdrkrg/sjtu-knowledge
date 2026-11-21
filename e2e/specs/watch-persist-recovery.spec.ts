import { expect, type Page, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { portalPath, portalUrl, resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import { startDaemonWatch } from "../harness/daemon";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { configureCanvasLogin, seedCanvas } from "../harness/fake-control";
import {
  insertDlqEntry,
  listDlqForCourse,
  readGrant,
  updateGrant,
} from "../harness/provisioning-seed";
import {
  clearWeknoraRequests,
  createWeknoraTenant,
  listWeknoraRequests,
} from "../harness/weknora-fixture";

const config = resolveConfig();

type SeededCourse = { id: number; name: string; ltiContextId: string | null };

/**
 * A create that succeeded before its mapping landed leaves an orphaned
 * resource. The watch pipeline adopts it by external ID — both when a crash
 * left no DLQ entry and when a persist entry (legacy payload without a
 * captured id) is replayed.
 */
test.describe
  .serial("watch adopts orphaned weknora resources", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });

    const teacher = {
      name: "持久者",
      email: "persist@sjtu.edu.cn",
      loginId: "persist",
      sisUserId: "25510903",
    };

    let portal: ProcessHandle | undefined;
    let watch: ProcessHandle | undefined;
    let course: SeededCourse;
    let replayCourse: SeededCourse;

    test.beforeAll(async () => {
      test.setTimeout(SPEC_TIMEOUT_MS);
      portal = await startPortal(config);
      const seed = await seedCanvas(config, {
        users: [teacher],
        courses: [
          {
            key: "persist-1",
            name: "持久课程",
            code: "PERSIST-1",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
          {
            key: "persist-2",
            name: "重放课程",
            code: "PERSIST-2",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
        ],
      });
      const first = seed.courses.find((entry) => entry.key === "persist-1");
      const second = seed.courses.find((entry) => entry.key === "persist-2");
      if (!first || !second) throw new Error("seed did not return both courses");
      course = { ...first, name: "持久课程" };
      replayCourse = { ...second, name: "重放课程" };
      await configureCanvasLogin(
        config,
        seed.users.find((user) => user.email === teacher.email)?.id ?? null,
      );
    });

    test.afterAll(async () => {
      if (watch) await stopProcess(watch);
      if (portal) await stopProcess(portal);
    });

    /** Authorize one course in the portal so its pending grant exists. */
    async function authorize(page: Page, target: SeededCourse): Promise<void> {
      await page.goto(portalUrl(config, `/api/auth/canvas/start?courseId=${target.id}`));
      await page.waitForURL((url) => url.pathname === portalPath(config, "/courses"), {
        timeout: 60_000,
      });
      const confirm = page.getByRole("button", { name: "确认授权" });
      await expect(confirm).toBeVisible({ timeout: 45_000 });
      await confirm.click();
      await expect(page.getByText("授权请求已接受。")).toBeVisible({ timeout: 45_000 });
    }

    /** The watch never POSTs a tenant for this course. */
    async function tenantCreates(target: SeededCourse) {
      const requests = await listWeknoraRequests(config);
      return requests.filter(
        (entry) =>
          entry.method === "POST" &&
          entry.path === "/api/v1/tenants" &&
          (entry.body as { external_id?: string } | undefined)?.external_id === externalId(target),
      );
    }

    function externalId(target: SeededCourse): string {
      return `canvas:${target.id}`;
    }

    test("adopts the tenant left by a crash without recreating it", async ({ page }) => {
      await authorize(page, course);

      // The crash window: the tenant was created but the mapping never landed,
      // so the grant has no tenant id and no DLQ entry records the failure.
      const tenant = await createWeknoraTenant(config, "Renamed after create", externalId(course));
      await clearWeknoraRequests(config);

      watch = await startDaemonWatch(config);
      try {
        await expect
          .poll(async () => (await readGrant(config, course.id))?.status, { timeout: 90_000 })
          .toBe("active");
        const grant = await readGrant(config, course.id);
        expect(grant?.tenant_id).toBe(String(tenant.id));
        await expect
          .poll(async () => (await listDlqForCourse(config, course.id)).length, { timeout: 30_000 })
          .toBe(0);

        // The orphaned tenant is adopted by external ID; the knowledge base and
        // datasource are created under it and the first sync is triggered.
        expect(await tenantCreates(course)).toHaveLength(0);
        const requests = await listWeknoraRequests(config);
        expect(
          requests.some(
            (entry) => entry.method === "GET" && entry.path === "/api/v1/tenants/search",
          ),
        ).toBe(true);
        expect(
          requests.some(
            (entry) => entry.method === "POST" && entry.path === "/api/v1/knowledge-bases",
          ),
        ).toBe(true);
        expect(
          requests.some((entry) => entry.method === "POST" && entry.path === "/api/v1/datasource"),
        ).toBe(true);
        expect(requests.some((entry) => entry.path.endsWith("/sync"))).toBe(true);
      } finally {
        await stopProcess(watch);
        watch = undefined;
      }
    });

    test("replays a persist entry without a captured id by finding the tenant", async ({
      page,
    }) => {
      await authorize(page, replayCourse);

      // A persist failure recorded before the mapping landed: the legacy entry
      // carries no captured id, so recovery must find the tenant by external ID.
      const tenant = await createWeknoraTenant(
        config,
        "Edited workspace",
        externalId(replayCourse),
      );
      await clearWeknoraRequests(config);
      await updateGrant(config, replayCourse.id, {
        status: "error",
        tenantId: null,
        kbId: null,
        dsId: null,
        lastSyncError: "db unavailable",
      });
      await insertDlqEntry(config, {
        courseId: replayCourse.id,
        operation: "persist_tenant",
        payload: { courseId: replayCourse.id },
        error: "db unavailable",
      });

      watch = await startDaemonWatch(config);
      try {
        await expect
          .poll(async () => (await readGrant(config, replayCourse.id))?.status, { timeout: 90_000 })
          .toBe("active");
        const grant = await readGrant(config, replayCourse.id);
        expect(grant?.tenant_id).toBe(String(tenant.id));
        await expect
          .poll(async () => (await listDlqForCourse(config, replayCourse.id)).length, {
            timeout: 30_000,
          })
          .toBe(0);
        expect(await tenantCreates(replayCourse)).toHaveLength(0);
      } finally {
        await stopProcess(watch);
        watch = undefined;
      }
    });
  });
