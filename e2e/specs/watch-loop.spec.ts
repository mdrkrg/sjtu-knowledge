import { expect, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import { startDaemonWatch } from "../harness/daemon";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { configureCanvasLogin, seedCanvas } from "../harness/fake-control";
import { listDlqForCourse, readGrant } from "../harness/provisioning-seed";
import { configureWeknoraInjectors, failNextWeknoraPlatform } from "../harness/weknora-fixture";

const config = resolveConfig();

/**
 * The watch loop is the daemon's long-lived driver: it claims pending grants,
 * replays the dlq, and sweeps the roster on independent ticks against one
 * shared repository instance. This spec exercises the failure-to-replay loop
 * end to end, which the run-once specs cannot: a course that fails provisioning
 * inside the watch process must be picked up again by the dlq tick in that same
 * process. The portal boots its own dev server on the fixed portal port.
 */
test.describe
  .serial("daemon watch loop", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });
    const teacher = {
      name: "观测者",
      email: "watch@sjtu.edu.cn",
      loginId: "watch",
      sisUserId: "25510901",
    };

    let portal: ProcessHandle | undefined;
    let watch: ProcessHandle | undefined;
    let course: { id: number; name: string; ltiContextId: string | null };

    test.beforeAll(async () => {
      test.setTimeout(SPEC_TIMEOUT_MS);
      portal = await startPortal(config);
      const seed = await seedCanvas(config, {
        users: [teacher],
        courses: [
          {
            key: "watch-1",
            name: "观测课程",
            code: "WATCH-1",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
        ],
      });
      const seeded = seed.courses.find((entry) => entry.key === "watch-1");
      if (!seeded) throw new Error("seed did not return the course");
      course = { ...seeded, name: "观测课程" };
      await configureCanvasLogin(
        config,
        seed.users.find((user) => user.email === teacher.email)?.id ?? null,
      );
    });

    test.afterAll(async () => {
      // Clear any unconsumed injector so it cannot leak into another spec.
      await configureWeknoraInjectors(config, {});
      if (watch) await stopProcess(watch);
      if (portal) await stopProcess(portal);
    });

    test("auto-replays a failed provisioning through the dlq", async ({ page }) => {
      // Authorize the course in the portal: writes the durable token and a
      // pending grant for the watch loop to claim.
      await page.goto(`${config.portalOrigin}/api/auth/canvas/start?courseId=${course.id}`);
      await page.waitForURL((url) => url.pathname === "/courses", { timeout: 60_000 });
      const confirm = page.getByRole("button", { name: "确认授权" });
      await expect(confirm).toBeVisible({ timeout: 45_000 });
      await confirm.click();
      await expect(page.getByText("授权请求已接受。")).toBeVisible({ timeout: 45_000 });

      // Fail the first knowledge-base create so the first provisioning run
      // errors inside the watch process; the injector is consumed once.
      await failNextWeknoraPlatform(config, {
        method: "POST",
        path: "/api/v1/knowledge-bases",
        status: 500,
        bodyMatch: { name: `course-${course.id}` },
      });

      watch = startDaemonWatch(config);

      // The failure lands as an error grant plus a dlq entry.
      await expect
        .poll(async () => (await readGrant(config, course.id))?.status, { timeout: 60_000 })
        .toBe("error");
      await expect
        .poll(async () => (await listDlqForCourse(config, course.id)).length, { timeout: 30_000 })
        .toBeGreaterThan(0);

      // The dlq tick replays it in the same process and the course converges.
      await expect
        .poll(async () => (await readGrant(config, course.id))?.status, { timeout: 90_000 })
        .toBe("active");
      await expect
        .poll(async () => (await listDlqForCourse(config, course.id)).length, { timeout: 30_000 })
        .toBe(0);
    });
  });
