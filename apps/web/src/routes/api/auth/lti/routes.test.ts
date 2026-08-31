import { afterEach, describe, expect, it, vi } from "vitest";
import { ltiHandoffEnabled } from "@/server/auth/lti/config";
import {
  clearLtiProbeCookie,
  ltiHandoffConfirmPath,
  ltiProbeCookie,
  ltiProbePageHtml,
  readLtiProbeCookie,
} from "@/server/auth/lti/probe";
import { GET as cookieProbe } from "./cookie-probe";

const probeRequest = (cookie?: string) =>
  new Request("http://localhost:3000/api/auth/lti/cookie-probe", {
    headers: cookie ? { cookie } : {},
  });

describe("LTI handoff feature flag", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is disabled without the shared secret", () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "");
    expect(ltiHandoffEnabled()).toBe(false);
  });

  it("is enabled once the shared secret is set", () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    expect(ltiHandoffEnabled()).toBe(true);
  });
});

describe("cookie-probe route", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is closed entirely when the feature is disabled", async () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "");
    const response = await cookieProbe({ request: probeRequest() });
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("seeds the probe cookie on the first request", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    const response = await cookieProbe({ request: probeRequest() });
    expect(response.status).toBe(204);
    const setCookie = response.headers.get("set-cookie");
    expect(setCookie).toMatch(/^sjtu_lti_probe=1; Path=\/; HttpOnly; SameSite=Lax; Max-Age=60$/);
  });

  it("reports support and clears the cookie when it round-trips", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    const response = await cookieProbe({ request: probeRequest("sjtu_lti_probe=1") });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ supported: true });
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("probe cookie and page", () => {
  it("reads the probe cookie from the request", () => {
    expect(readLtiProbeCookie(probeRequest("other=2; sjtu_lti_probe=1"))).toBe("1");
    expect(readLtiProbeCookie(probeRequest("other=2"))).toBeNull();
    expect(readLtiProbeCookie(probeRequest())).toBeNull();
  });

  it("builds the confirm path with an encoded single ticket", () => {
    expect(ltiHandoffConfirmPath("abc.def+1")).toBe(
      "/api/auth/lti/handoff?ticket=abc.def%2B1&confirm=1",
    );
  });

  it("mirrors the hardened session attributes in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(ltiProbeCookie()).toContain(
      "__Host-sjtu_lti_probe=1; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=60",
    );
    expect(clearLtiProbeCookie()).toContain(
      "__Host-sjtu_lti_probe=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0",
    );
  });

  it("renders the probe page with a script-safe confirm path and escape affordance", () => {
    const html = ltiProbePageHtml(ltiHandoffConfirmPath('tick"et</script>'));
    expect(html).toContain(
      'var confirmPath = "/api/auth/lti/handoff?ticket=tick%22et%3C%2Fscript%3E&confirm=1"',
    );
    expect(html).toContain("在完整界面打开");
    expect(html).toContain("/api/auth/lti/cookie-probe");
    expect(html).not.toContain('tick"et');
  });

  it("rejects non-root-relative confirm paths", () => {
    expect(() => ltiProbePageHtml("https://evil.test/open")).toThrow();
  });
});
