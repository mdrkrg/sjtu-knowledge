import { expect, test } from "@playwright/test";
import { startWeb } from "../harness/apps";
import { resolveConfig, SPEC_TIMEOUT_MS, webUrl } from "../harness/config";
import { type ProcessHandle, stopProcess } from "../harness/exec";
import {
  addWeknoraMember,
  createWeknoraTenant,
  createWeknoraUser,
  mintWeknoraTicket,
} from "../harness/weknora-fixture";

const config = resolveConfig();

/**
 * Gating cases run against extra web instances with LTI env vars removed,
 * so they boot their own servers (serial, one describe).
 */
test.describe
  .serial("LTI entry gating", () => {
    test.describe.configure({ timeout: SPEC_TIMEOUT_MS });
    const disabledPort = config.portBase + 110;
    const misconfiguredPort = config.portBase + 111;
    const disabledRoot = `http://127.0.0.1:${disabledPort}${config.webBasePath}`;
    const misconfiguredRoot = `http://127.0.0.1:${misconfiguredPort}${config.webBasePath}`;
    let disabledWeb: ProcessHandle | undefined;
    let misconfiguredWeb: ProcessHandle | undefined;

    test.beforeAll(async () => {
      test.setTimeout(SPEC_TIMEOUT_MS);
      // Secret empty: the whole LTI entry is closed. Empty string (not
      // undefined) so the loader does not refill it from apps/web/.env.
      disabledWeb = await startWeb(config, { LTI_HANDOFF_SHARED_SECRET: "" }, disabledPort);
      // Secret set but routing data source missing.
      misconfiguredWeb = await startWeb(
        config,
        { PROVISIONING_DATABASE_URL: "" },
        misconfiguredPort,
      );
    });

    test.afterAll(async () => {
      if (disabledWeb) await stopProcess(disabledWeb);
      if (misconfiguredWeb) await stopProcess(misconfiguredWeb);
    });

    test("without the shared secret handoff and probe answer 404", async ({ request }) => {
      const handoff = await request.get(`${disabledRoot}/api/auth/lti/handoff?ticket=x`);
      expect(handoff.status()).toBe(404);
      const probe = await request.get(`${disabledRoot}/api/auth/lti/cookie-probe`);
      expect(probe.status()).toBe(404);
    });

    test("ticket parameter missing or duplicated redirects as invalid", async ({ request }) => {
      const missing = await request.get(webUrl(config, "/api/auth/lti/handoff"), {
        maxRedirects: 0,
      });
      expect(missing.status()).toBe(303);
      expect(missing.headers().location).toContain("lti_error=lti_invalid_ticket");

      const duplicated = await request.get(
        webUrl(config, "/api/auth/lti/handoff?ticket=a&ticket=b"),
        { maxRedirects: 0 },
      );
      expect(duplicated.status()).toBe(303);
      expect(duplicated.headers().location).toContain("lti_error=lti_invalid_ticket");
    });

    test("with the secret the probe page is served without consuming the ticket", async ({
      request,
    }) => {
      const response = await request.get(
        webUrl(config, "/api/auth/lti/handoff?ticket=gating-ticket"),
      );
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toContain("text/html");
      const setCookies = response
        .headersArray()
        .filter((header) => header.name.toLowerCase() === "set-cookie");
      // The probe stage must not open a session or consume the ticket.
      expect(setCookies).toHaveLength(0);
      const body = await response.text();
      expect(body).toContain(`${config.webBasePath}/api/auth/lti/cookie-probe`);
      expect(body).toContain("gating-ticket");
    });

    test("without the routing data source confirm fails as misconfigured", async ({ request }) => {
      // Redeem must succeed (real user with a workspace) so that only the
      // routing step can fail.
      const tenant = await createWeknoraTenant(config, "Gating Workspace");
      const user = await createWeknoraUser(config, {
        username: "GatingU",
        email: "gatingu@users.lti.invalid",
      });
      await addWeknoraMember(config, tenant.id, "gatingu@users.lti.invalid", "admin");
      // A non-empty context forces the grants lookup, which needs the missing
      // PROVISIONING_DATABASE_URL.
      const ticket = await mintWeknoraTicket(config, { userId: user, contextId: "t".repeat(40) });
      const confirm = await request.get(
        `${misconfiguredRoot}/api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}&confirm=1`,
        { maxRedirects: 0 },
      );
      expect(confirm.status()).toBe(303);
      expect(confirm.headers().location).toContain("lti_error=lti_misconfigured");
    });
  });
