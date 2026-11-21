import { expect, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { portalUrl, resolveConfig, UI_BOOT_TIMEOUT_MS, webPath, webUrl } from "../harness/config";
import { stopProcess } from "../harness/exec";
import { seedGrants } from "../harness/provisioning-seed";
import {
  addWeknoraMember,
  clearWeknoraInjectors,
  clearWeknoraRequests,
  configureWeknoraInjectors,
  createWeknoraTenant,
  createWeknoraUser,
  listWeknoraRequests,
  mintWeknoraTicket,
} from "../harness/weknora-fixture";

const config = resolveConfig();

/** Opaque course context ids, shaped like Canvas HMAC identifiers. */
const CTX_A = `${"a".repeat(39)}1`;
const CTX_B = `${"b".repeat(39)}2`;
const CTX_C = `${"c".repeat(39)}3`;
const CTX_UNKNOWN = "f".repeat(40);

const TEACHER = { username: "T9001", email: "T9001@users.lti.invalid" };
const STUDENT = { username: "S9001", email: "S9001@users.lti.invalid" };

let tenantAId: number;
let tenantBId: number;
let teacherId: string;
let studentId: string;

function handoffConfirmUrl(ticket: string): string {
  return webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}&confirm=1`);
}

/** The freshly issued session token, ignoring the Max-Age=0 clears. */
function sessionCookieToken(setCookies: string[]): string | null {
  for (const value of setCookies) {
    if (/Max-Age=0/.test(value)) continue;
    const match = /(?:^|;\s*)sjtu_session=([A-Za-z0-9_-]{43})/.exec(value);
    if (match) return match[1];
  }
  return null;
}

function clearedCookieCount(setCookies: string[]): number {
  return setCookies.filter((value) => /sjtu_session=;/.test(value) && /Max-Age=0/.test(value))
    .length;
}

test.describe("handoff routing and failure semantics", () => {
  test.beforeAll(async () => {
    const tenantA = await createWeknoraTenant(config, "E2E Course Workspace A");
    const tenantB = await createWeknoraTenant(config, "E2E Course Workspace B");
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;
    teacherId = await createWeknoraUser(config, TEACHER);
    studentId = await createWeknoraUser(config, STUDENT);
    await addWeknoraMember(config, tenantAId, TEACHER.email, "admin");
    await addWeknoraMember(config, tenantBId, TEACHER.email, "admin");
    // The student only belongs to workspace A: enough for redeem, not for B.
    await addWeknoraMember(config, tenantAId, STUDENT.email, "viewer");

    await seedGrants(config, [
      {
        courseId: 9001,
        teacherEmail: TEACHER.email,
        teacherSisUserId: TEACHER.username,
        tenantId: String(tenantAId),
        kbId: "kb-9001",
        dsId: "ds-9001",
        ltiContextId: CTX_A,
      },
      {
        courseId: 9002,
        teacherEmail: TEACHER.email,
        teacherSisUserId: TEACHER.username,
        tenantId: String(tenantBId),
        kbId: "kb-9002",
        dsId: "ds-9002",
        ltiContextId: CTX_B,
      },
      {
        // Course 9003 is routed to B: the student is not a member there.
        courseId: 9003,
        teacherEmail: TEACHER.email,
        teacherSisUserId: TEACHER.username,
        tenantId: String(tenantBId),
        kbId: "kb-9003",
        dsId: "ds-9003",
        ltiContextId: CTX_C,
      },
    ]);
  });

  test.beforeEach(async () => {
    await clearWeknoraInjectors(config);
    await clearWeknoraRequests(config);
  });

  test("portal confirms the mapped course and hands the native SPA only a code", async () => {
    const portal = await startPortal(config, {
      WEKNORA_BASE_URL: config.weknoraBaseUrl,
      WEKNORA_FRONTEND_URL: `${config.weknoraBaseUrl}/native/`,
      LTI_HANDOFF_SHARED_SECRET: config.ltiSharedSecret,
    });

    try {
      const ticket = await mintWeknoraTicket(config, { userId: teacherId, contextId: CTX_B });
      const response = await fetch(
        portalUrl(config, `/api/course-entry/handoff?ticket=${encodeURIComponent(ticket)}`),
        { redirect: "manual" },
      );

      expect(response.status).toBe(303);
      expect(response.headers.getSetCookie()).toEqual([]);

      const target = new URL(response.headers.get("location") ?? "");
      expect(target.href.split("#")[0]).toBe(`${config.weknoraBaseUrl}/native/`);
      expect(target.hash).toMatch(/^#course_lti_code=[\w-]+$/);

      const requests = await listWeknoraRequests(config);
      expect(requests.find((entry) => entry.path === "/lti/course/confirm")?.body).toMatchObject({
        tenant_id: tenantBId,
      });
      expect(requests.some((entry) => entry.path === "/api/v1/auth/switch-tenant")).toBe(false);
    } finally {
      await stopProcess(portal);
    }
  });

  test("teacher ticket lands in the routed course workspace", { tag: "@session" }, async ({
    page,
  }) => {
    const ticket = await mintWeknoraTicket(config, { userId: teacherId, contextId: CTX_A });
    await page.goto(webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}`));
    await page.waitForURL(
      (url) => url.pathname === webPath(config, "/") && !url.searchParams.has("lti_error"),
      {
        timeout: 20_000,
      },
    );

    const directory = await page.request.get(webUrl(config, "/api/workspaces"));
    expect(directory.status()).toBe(200);
    const payload = (await directory.json()) as {
      success: boolean;
      data: { activeWorkspaceId: string | null; workspaces: Array<{ id: string; name: string }> };
    };
    expect(payload.success).toBe(true);
    expect(payload.data.activeWorkspaceId).toBe(String(tenantAId));
    const names = payload.data.workspaces.map((workspace) => workspace.name);
    expect(names).toContain("E2E Course Workspace A");
    expect(names).toContain("E2E Course Workspace B");

    const requests = await listWeknoraRequests(config);
    const redeem = requests.find((entry) => entry.path === "/lti/tickets/redeem");
    expect(redeem).toBeDefined();
    expect(redeem?.headers.authorization).toBe(`Bearer ${config.ltiSharedSecret}`);
    const switchCall = requests.find((entry) => entry.path === "/api/v1/auth/switch-tenant");
    expect(switchCall?.body).toMatchObject({ tenant_id: tenantAId });
  });

  test("a second course ticket switches the active workspace", { tag: "@session" }, async ({
    page,
  }) => {
    const ticket = await mintWeknoraTicket(config, { userId: teacherId, contextId: CTX_B });
    await page.goto(webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}`));
    await page.waitForURL(
      (url) => url.pathname === webPath(config, "/") && !url.searchParams.has("lti_error"),
      {
        timeout: 20_000,
      },
    );

    const directory = await page.request.get(webUrl(config, "/api/workspaces"));
    const payload = (await directory.json()) as {
      data: { activeWorkspaceId: string | null };
    };
    expect(payload.data.activeWorkspaceId).toBe(String(tenantBId));

    const requests = await listWeknoraRequests(config);
    const switchCall = requests.find((entry) => entry.path === "/api/v1/auth/switch-tenant");
    expect(switchCall?.body).toMatchObject({ tenant_id: tenantBId });
  });

  test("switching identity revokes the previous handoff session", { tag: "@session" }, async () => {
    const teacherTicket = await mintWeknoraTicket(config, { userId: teacherId, contextId: CTX_A });
    const first = await fetch(handoffConfirmUrl(teacherTicket), { redirect: "manual" });
    expect(first.status).toBe(303);
    const firstCookies = first.headers.getSetCookie();
    const firstSession = sessionCookieToken(firstCookies);
    expect(firstSession).not.toBeNull();
    expect(clearedCookieCount(firstCookies)).toBe(2);

    const studentTicket = await mintWeknoraTicket(config, { userId: studentId, contextId: CTX_A });
    const second = await fetch(handoffConfirmUrl(studentTicket), {
      redirect: "manual",
      headers: { cookie: `sjtu_session=${firstSession}` },
    });
    expect(second.status).toBe(303);
    const secondCookies = second.headers.getSetCookie();
    const secondSession = sessionCookieToken(secondCookies);
    expect(secondSession).not.toBeNull();
    expect(secondSession).not.toBe(firstSession);
    expect(clearedCookieCount(secondCookies)).toBe(2);

    const replay = await fetch(webUrl(config, "/api/workspaces"), {
      headers: { cookie: `sjtu_session=${firstSession}` },
    });
    expect(replay.status).toBe(401);

    const current = await fetch(webUrl(config, "/api/workspaces"), {
      headers: { cookie: `sjtu_session=${secondSession}` },
    });
    expect(current.status).toBe(200);
  });

  test("an unmapped context renders the course-unavailable page", async ({ page }) => {
    const ticket = await mintWeknoraTicket(config, { userId: teacherId, contextId: CTX_UNKNOWN });
    await page.goto(webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}`));
    await page.waitForURL((url) => url.searchParams.get("lti_error") === "lti_course_unmapped", {
      timeout: 20_000,
    });
    await expect(page.getByText("课程尚未开通知识空间。")).toBeVisible({
      timeout: UI_BOOT_TIMEOUT_MS,
    });

    // Identity resolution and redemption stay decoupled from routing.
    const requests = await listWeknoraRequests(config);
    expect(requests.find((entry) => entry.path === "/lti/tickets/redeem")).toBeDefined();
  });

  test("a non-member lands on the roster-missing page", async ({ page }) => {
    const ticket = await mintWeknoraTicket(config, { userId: studentId, contextId: CTX_C });
    await page.goto(webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}`));
    await page.waitForURL((url) => url.searchParams.get("lti_error") === "lti_membership_missing", {
      timeout: 20_000,
    });
    await expect(page.getByText("名单尚未同步，请稍后再试。")).toBeVisible({
      timeout: UI_BOOT_TIMEOUT_MS,
    });

    // Redeem succeeded and the membership check failed separately.
    const requests = await listWeknoraRequests(config);
    expect(requests.find((entry) => entry.path === "/lti/tickets/redeem")).toBeDefined();
    expect(requests.find((entry) => entry.path === "/api/v1/auth/switch-tenant")).toBeDefined();
  });

  test("replaying the confirm URL fails as ticket used", async ({ request }) => {
    const ticket = await mintWeknoraTicket(config, { userId: teacherId, contextId: CTX_A });
    const confirmPath = `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}&confirm=1`;

    const first = await request.get(webUrl(config, confirmPath), { maxRedirects: 0 });
    expect(first.status()).toBe(303);
    expect(first.headers().location).toBe(webUrl(config, "/"));

    const replay = await request.get(webUrl(config, confirmPath), { maxRedirects: 0 });
    expect(replay.status()).toBe(303);
    expect(replay.headers().location).toContain("lti_error=lti_ticket_used");
  });

  test("an unknown ticket fails as invalid", async ({ request }) => {
    const confirm = await request.get(
      webUrl(
        config,
        `/api/auth/lti/handoff?ticket=${encodeURIComponent("no-such-ticket")}&confirm=1`,
      ),
      { maxRedirects: 0 },
    );
    expect(confirm.status()).toBe(303);
    expect(confirm.headers().location).toContain("lti_error=lti_invalid_ticket");
  });

  test("a workspace-less account fails as no workspace", async ({ request }) => {
    await configureWeknoraInjectors(config, {
      redeem: {
        status: 403,
        body: { error: "user has no default workspace", code: "no_workspace" },
      },
    });
    const ticket = await mintWeknoraTicket(config, { userId: teacherId, contextId: CTX_A });
    const confirm = await request.get(
      webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}&confirm=1`),
      { maxRedirects: 0 },
    );
    expect(confirm.status()).toBe(303);
    expect(confirm.headers().location).toContain("lti_error=lti_no_workspace");
  });

  test("a broken provider fails as unavailable", async ({ request }) => {
    await configureWeknoraInjectors(config, {
      redeem: { status: 500, body: { error: "server error" } },
    });
    const ticket = await mintWeknoraTicket(config, { userId: teacherId, contextId: CTX_A });
    const confirm = await request.get(
      webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}&confirm=1`),
      { maxRedirects: 0 },
    );
    expect(confirm.status()).toBe(303);
    expect(confirm.headers().location).toContain("lti_error=lti_provider_unavailable");
  });

  test("an empty context logs into the default workspace without switching", async ({
    request,
  }) => {
    const ticket = await mintWeknoraTicket(config, { userId: teacherId, contextId: null });
    const confirm = await request.get(
      webUrl(config, `/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}&confirm=1`),
      { maxRedirects: 0 },
    );
    expect(confirm.status()).toBe(303);
    expect(confirm.headers().location).toBe(webUrl(config, "/"));

    const requests = await listWeknoraRequests(config);
    expect(requests.find((entry) => entry.path === "/lti/tickets/redeem")).toBeDefined();
    expect(requests.find((entry) => entry.path === "/api/v1/auth/switch-tenant")).toBeUndefined();
  });
});
