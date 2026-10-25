import { expect, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { portalPath, portalUrl, resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import { startDaemonWatch } from "../harness/daemon";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { configureCanvasLogin, seedCanvas } from "../harness/fake-control";
import { insertDlqEntry, listDlqForCourse, readGrant } from "../harness/provisioning-seed";

const config = resolveConfig();

/**
 * A re-authorization requeues a course without consuming its old dlq entry, so
 * the entry could replay the pipeline again in parallel with the completed
 * course. Once provisioning succeeds the course is authoritative, so the stale
 * entry must be retired rather than replayed.
 */
test.describe
  .serial("watch retires superseded provisioning entries", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });
    const teacher = {
      name: "陈旧者",
      email: "stale@sjtu.edu.cn",
      loginId: "stale",
      sisUserId: "25510902",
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
            key: "stale-1",
            name: "陈旧课程",
            code: "STALE-1",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
        ],
      });
      const seeded = seed.courses.find((entry) => entry.key === "stale-1");
      if (!seeded) throw new Error("seed did not return the course");
      course = { ...seeded, name: "陈旧课程" };
      await configureCanvasLogin(
        config,
        seed.users.find((user) => user.email === teacher.email)?.id ?? null,
      );
    });

    test.afterAll(async () => {
      if (watch) await stopProcess(watch);
      if (portal) await stopProcess(portal);
    });

    test("retires a stale provisioning entry once the course converges", async ({ page }) => {
      await page.goto(portalUrl(config, `/api/auth/canvas/start?courseId=${course.id}`));
      await page.waitForURL((url) => url.pathname === portalPath(config, "/courses"), {
        timeout: 60_000,
      });
      const confirm = page.getByRole("button", { name: "确认授权" });
      await expect(confirm).toBeVisible({ timeout: 45_000 });
      await confirm.click();
      await expect(page.getByText("授权请求已接受。")).toBeVisible({ timeout: 45_000 });

      // A stale provisioning entry from an earlier attempt, deliberately not due
      // so only the success-time retirement can remove it.
      await insertDlqEntry(config, {
        courseId: course.id,
        operation: "trigger_sync",
        payload: { courseId: course.id },
        nextRetryAt: new Date(Date.now() + 60 * 60 * 1000),
      });

      watch = await startDaemonWatch(config);
      try {
        await expect
          .poll(async () => (await readGrant(config, course.id))?.status, { timeout: 90_000 })
          .toBe("active");
        await expect
          .poll(async () => (await listDlqForCourse(config, course.id)).length, { timeout: 30_000 })
          .toBe(0);
      } finally {
        await stopProcess(watch);
        watch = undefined;
      }
    });
  });
