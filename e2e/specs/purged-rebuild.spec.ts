import { chromium, expect, type Page, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { portalPath, portalUrl, resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import { runDaemonOnce, startDaemonWatch } from "../harness/daemon";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { configureCanvasLogin, seedCanvas } from "../harness/fake-control";
import {
  listAuditEvents,
  readCourseTeacher,
  readEnrollment,
  readGrant,
} from "../harness/provisioning-seed";
import {
  clearWeknoraInjectors,
  getWeknoraState,
  listWeknoraRequests,
} from "../harness/weknora-fixture";

const config = resolveConfig();

/**
 * Revoking the last authorization deletes the Course Workspace and lands the
 * grant in `purged`. A course teacher who re-authenticates then rebuilds a
 * fresh workspace: the grant returns to `pending` with no mappings, the
 * daemon creates a new tenant, and the teacher and their students are added
 * back. This is the recovery path #62 was stuck on — before it, the
 * confirmation only wrote consent and the card never moved off "not
 * created".
 */
test.describe
  .serial("purged workspace rebuild", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });
    const teacher = {
      name: "重建者",
      email: "rebuild@sjtu.edu.cn",
      loginId: "rebuild",
      sisUserId: "25510921",
    };
    const student = {
      name: "重建生",
      email: "rebuild-stu@sjtu.edu.cn",
      loginId: "rebuildstu",
      sisUserId: "25510922",
    };
    const synthetic = (sisUserId: string) => `${sisUserId}@users.lti.invalid`;

    let portal: ProcessHandle | undefined;
    let watch: ProcessHandle | undefined;
    let course: { id: number; ltiContextId: string | null };
    let firstTenantId: string;
    // One shared context across the three steps: the Portal session cookie is
    // established once, and the later steps reuse it through `page.request`.
    let page: Page;
    let closeBrowser: (() => Promise<void>) | undefined;

    test.beforeAll(async () => {
      test.setTimeout(SPEC_TIMEOUT_MS);
      portal = await startPortal(config);
      const seed = await seedCanvas(config, {
        users: [teacher, student],
        courses: [
          {
            key: "rebuild-1",
            name: "重建课程",
            code: "REBUILD-1",
            teacherEmails: [teacher.email],
            studentEmails: [student.email],
          },
        ],
      });
      const seeded = seed.courses.find((entry) => entry.key === "rebuild-1");
      if (!seeded) throw new Error("seed did not return the course");
      course = seeded;
      await configureCanvasLogin(
        config,
        seed.users.find((user) => user.email === teacher.email)?.id ?? null,
      );
      const browser = await chromium.launch();
      const context = await browser.newContext();
      page = await context.newPage();
      closeBrowser = () => browser.close();
    });

    test.afterAll(async () => {
      // Clear any unconsumed injector so it cannot leak into another spec.
      await clearWeknoraInjectors(config);
      if (watch) await stopProcess(watch);
      if (closeBrowser) await closeBrowser();
      if (portal) await stopProcess(portal);
    });

    /** OAuth round trip through the fake Canvas, landing on the course center. */
    async function login(): Promise<void> {
      await page.goto(portalUrl(config, `/api/auth/canvas/start?courseId=${course.id}`));
      await page.waitForURL((url) => url.pathname === portalPath(config, "/courses"), {
        timeout: 60_000,
      });
    }

    /** Revoke the teacher's only authorization, confirming the deletion. */
    async function revokeLastAuthorization(): Promise<void> {
      const manage = portalUrl(config, `/api/courses/${course.id}/manage`);
      const headers = { origin: config.portalOrigin };
      const unconfirmed = await page.request.post(manage, {
        headers,
        data: { action: "revoke" },
      });
      expect(unconfirmed.status()).toBe(409);
      const confirmed = await page.request.post(manage, {
        headers,
        data: { action: "revoke", confirmDeletion: true },
      });
      expect(confirmed.status()).toBe(200);
    }

    test("authorize, provision, and enroll the roster", async () => {
      await login();
      const authorize = page.getByRole("button", { name: "确认授权" });
      await expect(authorize).toBeVisible({ timeout: 45_000 });
      await authorize.click();
      await expect(page.getByText("授权请求已接受。")).toBeVisible({ timeout: 45_000 });
      expect((await readGrant(config, course.id))?.status).toBe("pending");

      await runDaemonOnce(config, "provision-pending");
      const provisioned = await readGrant(config, course.id);
      expect(provisioned?.status).toBe("active");
      firstTenantId = String(provisioned?.tenant_id ?? "");
      expect(firstTenantId).not.toBe("");
      expect(String(provisioned?.kb_id ?? "")).not.toBe("");
      expect(String(provisioned?.ds_id ?? "")).not.toBe("");
      expect(provisioned?.lti_context_id).toBe(course.ltiContextId);
      expect((await readCourseTeacher(config, course.id, teacher.email))?.status).toBe("active");

      await runDaemonOnce(config, "roster-sweep");
      expect((await readEnrollment(config, course.id, student.sisUserId))?.status).toBe("active");
      const state = await getWeknoraState(config);
      expect(state.tenants.find((tenant) => String(tenant.id) === firstTenantId)?.externalId).toBe(
        `canvas:${course.id}`,
      );
      expect(state.memberships[firstTenantId]).toContainEqual(
        expect.objectContaining({ role: "admin", email: synthetic(teacher.sisUserId) }),
      );
      expect(state.memberships[firstTenantId]).toContainEqual(
        expect.objectContaining({ role: "viewer", email: synthetic(student.sisUserId) }),
      );
    });

    test("the last revocation deletes the workspace and purges the grant", async () => {
      await revokeLastAuthorization();
      expect((await readGrant(config, course.id))?.status).toBe("deleting");
      expect((await readCourseTeacher(config, course.id, teacher.email))?.status).toBe("revoking");

      // A confirmation that lands while the deletion is running reports that
      // it was not applied: cancelling a deletion mid-flight is not safe and
      // this stage queues no intent, so the teacher has to confirm again once
      // the workspace can be re-authorized.
      await login();
      const deferred = await page.request.post(portalUrl(config, "/api/authorize/confirm"), {
        headers: { origin: config.portalOrigin },
        data: { courseIds: [course.id], recovery: false },
      });
      expect(deferred.status()).toBe(202);
      expect(await deferred.json()).toEqual({ accepted: [course.id], deferred: true });
      expect((await readGrant(config, course.id))?.status).toBe("deleting");
      expect((await readCourseTeacher(config, course.id, teacher.email))?.status).toBe("revoking");

      // Deletion convergence lives only in the watch loop's management step.
      watch = await startDaemonWatch(config);
      await expect
        .poll(async () => (await readGrant(config, course.id))?.status, { timeout: 120_000 })
        .toBe("purged");

      const purged = await readGrant(config, course.id);
      // The mappings go with the workspace so a rebuild cannot resume against
      // dead resources; the LTI context id stays as the Canvas routing key.
      expect(purged?.tenant_id).toBeNull();
      expect(purged?.kb_id).toBeNull();
      expect(purged?.ds_id).toBeNull();
      expect(purged?.lti_context_id).toBe(course.ltiContextId);
      expect((await readCourseTeacher(config, course.id, teacher.email))?.status).toBe("revoked");
      expect((await readEnrollment(config, course.id, student.sisUserId))?.status).toBe("left");

      const state = await getWeknoraState(config);
      expect(state.tenants.some((tenant) => String(tenant.id) === firstTenantId)).toBe(false);
      const requests = await listWeknoraRequests(config);
      expect(
        requests.some(
          (entry) => entry.method === "DELETE" && entry.path === `/api/v1/tenants/${firstTenantId}`,
        ),
      ).toBe(true);
      const revocations = await listAuditEvents(
        config,
        "course.authorization.revoke",
        String(course.id),
      );
      expect(revocations[0]?.metadata).toMatchObject({ deletesWorkspace: true });
    });

    test("a re-authorization rebuilds a fresh workspace", async () => {
      // Stop the watch loop before the run-once convergence below: the two
      // drivers would otherwise race over the same claims.
      if (watch) {
        await stopProcess(watch);
        watch = undefined;
      }

      await login();
      // The purged card is the rebuild entry point: the workspace is gone and
      // the copy says the content has to be re-synced.
      const reauthorize = page.getByRole("button", { name: "确认重新授权" });
      await expect(reauthorize).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText("知识空间已被清除，确认后将重建")).toBeVisible();
      await reauthorize.click();
      await expect(page.getByText("重新授权请求已接受。")).toBeVisible({ timeout: 45_000 });

      // The confirmation applies the transition itself: the grant is
      // `pending` again with no mappings, the re-authorizing teacher takes
      // over as Active Sync Teacher, and the teacher row reopens with it.
      const rebuilt = await readGrant(config, course.id);
      expect(rebuilt?.status).toBe("pending");
      expect(rebuilt?.tenant_id).toBeNull();
      expect(rebuilt?.kb_id).toBeNull();
      expect(rebuilt?.ds_id).toBeNull();
      expect(rebuilt?.active_sync_teacher_email).toBe(teacher.email);
      expect(rebuilt?.active_sync_teacher_sis_user_id).toBe(teacher.sisUserId);
      expect((await readCourseTeacher(config, course.id, teacher.email))?.status).toBe("pending");
      const rebuilds = await listAuditEvents(
        config,
        "course.provisioning.reprovision",
        String(course.id),
      );
      expect(rebuilds[0]?.actor_email).toBe(teacher.email);

      // The daemon provisions the fresh workspace on its next run.
      await runDaemonOnce(config, "provision-pending");
      const provisioned = await readGrant(config, course.id);
      expect(provisioned?.status).toBe("active");
      expect(provisioned?.active_sync_teacher_email).toBe(teacher.email);
      expect(provisioned?.active_sync_teacher_sis_user_id).toBe(teacher.sisUserId);
      const secondTenantId = String(provisioned?.tenant_id ?? "");
      expect(secondTenantId).not.toBe("");
      expect(secondTenantId).not.toBe(firstTenantId);
      // A fresh workspace reuses the course's external id, not its deleted tenant id.
      const provisionedState = await getWeknoraState(config);
      const matches = provisionedState.tenants.filter(
        (tenant) => tenant.externalId === `canvas:${course.id}`,
      );
      expect(matches.map((tenant) => String(tenant.id))).toEqual([secondTenantId]);
      expect(provisionedState.memberships[secondTenantId]).toContainEqual(
        expect.objectContaining({ role: "admin", email: synthetic(teacher.sisUserId) }),
      );

      // Students come back through the roster sweep rather than matching the
      // stale `left` rows and being skipped.
      await runDaemonOnce(config, "roster-sweep");
      expect((await readEnrollment(config, course.id, student.sisUserId))?.status).toBe("active");
      const sweptState = await getWeknoraState(config);
      expect(sweptState.memberships[secondTenantId]).toContainEqual(
        expect.objectContaining({ role: "viewer", email: synthetic(student.sisUserId) }),
      );
    });
  });
