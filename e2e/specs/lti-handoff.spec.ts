import { expect, test } from "@playwright/test";
import { startPortal } from "../harness/apps";
import { portalUrl, resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import { seedGrants } from "../harness/provisioning-seed";
import {
  clearWeknoraRequests,
  createWeknoraTenant,
  createWeknoraUser,
  listWeknoraRequests,
  mintWeknoraTicket,
} from "../harness/weknora-fixture";

const config = resolveConfig();
const contextId = "a".repeat(40);
const actor = { username: "T9001", email: "T9001@users.lti.invalid" };

test.describe("native course handoff", () => {
  let portal: ProcessHandle | undefined;
  let tenantId: number;
  let userId: string;

  test.beforeAll(async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);
    ({ id: tenantId } = await createWeknoraTenant(config, "E2E Course Workspace"));
    userId = await createWeknoraUser(config, actor);
    await seedGrants(config, [
      {
        courseId: 9001,
        teacherEmail: actor.email,
        teacherSisUserId: actor.username,
        tenantId: String(tenantId),
        kbId: "kb-9001",
        dsId: "ds-9001",
        ltiContextId: contextId,
      },
    ]);
    portal = await startPortal(config, {
      WEKNORA_BASE_URL: config.weknoraBaseUrl,
      WEKNORA_FRONTEND_URL: `${config.weknoraBaseUrl}/native/`,
      LTI_HANDOFF_SHARED_SECRET: config.ltiSharedSecret,
    });
  });

  test.afterAll(async () => {
    if (portal) await stopProcess(portal);
  });

  test.beforeEach(async () => {
    await clearWeknoraRequests(config);
  });

  function handoff(ticket: string): Promise<Response> {
    return fetch(
      portalUrl(config, `/api/course-entry/handoff?ticket=${encodeURIComponent(ticket)}`),
      {
        redirect: "manual",
      },
    );
  }

  test("confirms the mapped workspace and hands the SPA only a code", async () => {
    const ticket = await mintWeknoraTicket(config, { userId, contextId });
    const response = await handoff(ticket);

    expect(response.status).toBe(303);
    expect(response.headers.getSetCookie()).toEqual([]);
    const target = new URL(response.headers.get("location") ?? "");
    expect(target.href.split("#")[0]).toBe(`${config.weknoraBaseUrl}/native/`);
    expect(target.hash).toMatch(/^#course_lti_code=[\w-]+$/);

    const requests = await listWeknoraRequests(config);
    expect(requests.map((entry) => entry.path)).toEqual([
      "/lti/course/redeem",
      "/lti/course/confirm",
    ]);
    expect(requests[1]?.body).toMatchObject({ tenant_id: tenantId });
    expect((await handoff(ticket)).status).toBe(410);
  });

  test("does not confirm a ticket for an unmapped course", async () => {
    const ticket = await mintWeknoraTicket(config, { userId, contextId: "f".repeat(40) });
    const response = await handoff(ticket);

    expect(response.status).toBe(404);
    expect(response.headers.has("location")).toBe(false);
    expect((await listWeknoraRequests(config)).map((entry) => entry.path)).toEqual([
      "/lti/course/redeem",
    ]);
  });
});
