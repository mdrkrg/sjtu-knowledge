import { expect, type Page, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { portalPath, portalUrl, resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import { runDaemonOnce } from "../harness/daemon";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { configureCanvasLogin, seedCanvas } from "../harness/fake-control";
import { listAuditEvents, listDlqForCourse, readGrant } from "../harness/provisioning-seed";
import { clearWeknoraInjectors, failNextWeknoraPlatform } from "../harness/weknora-fixture";

const config = resolveConfig();

/**
 * A course whose provisioning failed offers a re-authorize entry point. The
 * confirmation consumes a fresh Canvas credential, requeues the grant for the
 * daemon, and records the requeue in the portal audit log.
 */
test.describe
  .serial("teacher re-authorization", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });
    const teacher = {
      name: "重授者",
      email: "reauth@sjtu.edu.cn",
      loginId: "reauth",
      sisUserId: "25510904",
    };

    let portal: ProcessHandle | undefined;
    let course: { id: number; name: string; ltiContextId: string | null };

    test.beforeAll(async () => {
      test.setTimeout(SPEC_TIMEOUT_MS);
      portal = await startPortal(config);
      const seed = await seedCanvas(config, {
        users: [teacher],
        courses: [
          {
            key: "reauth-1",
            name: "重授课程",
            code: "REAUTH-1",
            teacherEmails: [teacher.email],
            studentEmails: [],
          },
        ],
      });
      const seeded = seed.courses.find((entry) => entry.key === "reauth-1");
      if (!seeded) throw new Error("seed did not return the course");
      course = { ...seeded, name: "重授课程" };
      await configureCanvasLogin(
        config,
        seed.users.find((user) => user.email === teacher.email)?.id ?? null,
      );
    });

    test.afterAll(async () => {
      // Clear any unconsumed injector so it cannot leak into another spec.
      await clearWeknoraInjectors(config);
      if (portal) await stopProcess(portal);
    });

    /** OAuth round trip through the fake Canvas, landing on the course center. */
    async function login(page: Page): Promise<void> {
      await page.goto(portalUrl(config, `/api/auth/canvas/start?courseId=${course.id}`));
      await page.waitForURL((url) => url.pathname === portalPath(config, "/courses"), {
        timeout: 60_000,
      });
    }

    test("requeues a failed course and audits the requeue", async ({ page }) => {
      await login(page);
      const authorize = page.getByRole("button", { name: "确认授权" });
      await expect(authorize).toBeVisible({ timeout: 45_000 });
      await authorize.click();
      await expect(page.getByText("授权请求已接受。")).toBeVisible({ timeout: 45_000 });
      expect((await readGrant(config, course.id))?.status).toBe("pending");

      // Fail the first provisioning run so the course lands in error.
      await failNextWeknoraPlatform(config, {
        method: "POST",
        path: "/api/v1/knowledge-bases",
        status: 500,
        bodyMatch: { name: `course-${course.id}` },
      });
      await runDaemonOnce(config, "provision-pending");
      expect((await readGrant(config, course.id))?.status).toBe("error");
      expect((await listDlqForCourse(config, course.id)).length).toBeGreaterThan(0);

      // The error card's re-authorize action: a fresh OAuth round trip whose
      // confirmation requeues the grant instead of leaving it failed.
      await login(page);
      const reauthorize = page.getByRole("button", { name: "确认重新授权" });
      await expect(reauthorize).toBeVisible({ timeout: 45_000 });
      await reauthorize.click();
      await expect(page.getByText("重新授权请求已接受。")).toBeVisible({ timeout: 45_000 });

      expect((await readGrant(config, course.id))?.status).toBe("pending");
      const audits = await listAuditEvents(
        config,
        "course.provisioning.requeue",
        String(course.id),
      );
      expect(audits).toHaveLength(1);
      expect(audits[0]?.actor_email).toBe(teacher.email);

      // The requeued grant converges on the next daemon run.
      await runDaemonOnce(config, "provision-pending");
      expect((await readGrant(config, course.id))?.status).toBe("active");
    });
  });
