import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  consume: vi.fn(),
  establishAppSession: vi.fn(),
}));

vi.mock("@/server/auth/lti/handoff", () => ({ consumeLtiTicket: fixture.consume }));
vi.mock("@/server/auth/session", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...original,
    establishAppSession: fixture.establishAppSession,
  };
});

import { ltiHandoffEnabled } from "@/server/auth/lti/config";
import {
  clearLtiProbeCookie,
  ltiHandoffConfirmPath,
  ltiProbeCookie,
  ltiProbePageHtml,
  readLtiProbeCookie,
} from "@/server/auth/lti/probe";
import { setLogSinkForTests } from "@/server/logging";
import { GET as cookieProbe } from "./cookie-probe";
import { GET as handoff } from "./handoff";

const probeRequest = (cookie?: string) =>
  new Request("http://localhost:3000/api/auth/lti/cookie-probe", {
    headers: cookie ? { cookie } : {},
  });

const handoffRequest = (query: string) =>
  new Request(`http://localhost:3000/api/auth/lti/handoff?${query}`);

/** Contract: stage two revokes the previous session and clears both cookie jars. */
const ESTABLISHED_COOKIES = [
  "sjtu_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
  "sjtu_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
  "sjtu_session=session-token; Path=/; HttpOnly; SameSite=Lax",
];

beforeEach(() => {
  process.env.APP_PUBLIC_ORIGIN = "http://localhost:3000";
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
  afterEach(() => vi.unstubAllEnvs());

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

  it("keeps the handoff and cookie probe inside a non-root application base", () => {
    vi.stubEnv("BASE_URL", "/web/");

    const confirmPath = ltiHandoffConfirmPath("ticket-1");
    const html = ltiProbePageHtml(confirmPath);

    expect(confirmPath).toBe("/web/api/auth/lti/handoff?ticket=ticket-1&confirm=1");
    expect(html).toContain("/web/api/auth/lti/cookie-probe");
  });

  it("rejects non-root-relative confirm paths", () => {
    expect(() => ltiProbePageHtml("https://evil.test/open")).toThrow();
  });
});

describe("handoff route", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("is closed entirely when the feature is disabled", async () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "");
    const response = await handoff({ request: handoffRequest("ticket=abc&confirm=1") });
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("serves the relay page in stage one without consuming the ticket", async () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    const response = await handoff({ request: handoffRequest("ticket=abc") });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain("/api/auth/lti/cookie-probe");
    expect(html).toContain("ticket=abc&confirm=1");
    expect(fixture.consume).not.toHaveBeenCalled();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("redirects with an error code when the ticket parameter is missing or duplicated", async () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    for (const query of ["", "ticket=abc&ticket=def&confirm=1"]) {
      const response = await handoff({ request: handoffRequest(query) });
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(
        "http://localhost:3000/?lti_error=lti_invalid_ticket",
      );
    }
  });

  it("replaces any previous session and establishes the app session in stage two", async () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    fixture.consume.mockResolvedValue({
      userId: "user-1",
      accessToken: "access-1",
      refreshToken: "refresh-1",
    });
    fixture.establishAppSession.mockResolvedValue({
      created: { token: "session-token", session: { id: "session-1" } },
      cookies: ESTABLISHED_COOKIES,
    });
    const request = handoffRequest("ticket=abc&confirm=1");
    const response = await handoff({ request });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
    expect(response.headers.getSetCookie()).toEqual(ESTABLISHED_COOKIES);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(fixture.consume).toHaveBeenCalledWith("abc");
    expect(fixture.establishAppSession).toHaveBeenCalledWith(request, {
      userId: "user-1",
      accessToken: "access-1",
      refreshToken: "refresh-1",
      authMethod: "lti",
    });
  });

  it("maps handoff failures onto the lti_error redirect", async () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    const { LtiHandoffError } = await import("@/server/auth/lti/errors");
    fixture.consume.mockRejectedValue(new LtiHandoffError("lti_course_unmapped"));
    const response = await handoff({ request: handoffRequest("ticket=abc&confirm=1") });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/?lti_error=lti_course_unmapped",
    );
  });

  it("maps unexpected failures to provider unavailability", async () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    fixture.consume.mockRejectedValue(new Error("database unavailable"));
    const response = await handoff({ request: handoffRequest("ticket=abc&confirm=1") });
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/?lti_error=lti_provider_unavailable",
    );
  });

  it("logs handoff failures with the lti error code and detail", async () => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    const { LtiHandoffError } = await import("@/server/auth/lti/errors");
    const records: Record<string, unknown>[] = [];
    setLogSinkForTests((record) => records.push(record));
    try {
      fixture.consume.mockRejectedValue(
        new LtiHandoffError("lti_provider_unavailable", "redeem request failed: boom"),
      );
      await handoff({ request: handoffRequest("ticket=abc&confirm=1") });
      const record = records.find((entry) => entry.event === "lti.handoff_failed");
      expect(record).toMatchObject({
        level: "warn",
        lti_error_code: "lti_provider_unavailable",
        detail: "redeem request failed: boom",
        failure_stage: "lti_handoff",
      });
    } finally {
      setLogSinkForTests();
    }
  });
});
