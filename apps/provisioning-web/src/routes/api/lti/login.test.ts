import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LtiRuntime } from "@/server/auth/lti/launch-flow";

const fixture = vi.hoisted(() => ({
  getLtiRuntime: vi.fn(),
  handleLogin: vi.fn(),
}));

vi.mock("@/server/auth/lti/tool", () => ({ getLtiRuntime: fixture.getLtiRuntime }));
vi.mock("@/server/logger", async () => {
  const { mockPortalLogger } = await import("@/server/test-support/logger");
  return mockPortalLogger();
});

import { lastLog } from "@/server/test-support/logger";
import { GET, POST } from "./login";

const ISS = "https://canvas.test";
const CLIENT_ID = "10000000000001";

function stubRuntime(): void {
  const runtime = {
    tool: { handleLogin: fixture.handleLogin },
    storage: {},
    internalClientId: "client-row-id",
    config: {
      iss: ISS,
      clientId: CLIENT_ID,
      stateSecret: new Uint8Array(32),
      privateKeyPem: "unused",
      authUrl: `${ISS}/api/lti/authorize_redirect`,
      tokenUrl: `${ISS}/login/oauth2/token`,
      jwksUrl: `${ISS}/api/lti/security/jwks`,
      launchUrl: "https://portal.test/api/lti/launch",
    },
  } as unknown as LtiRuntime;
  fixture.getLtiRuntime.mockResolvedValue(runtime);
}

const LOGIN_FORM: Record<string, string> = {
  iss: ISS,
  client_id: CLIENT_ID,
  login_hint: "opaque-login-hint",
  target_link_uri: "https://portal.test/courses",
  lti_message_hint: "message-hint-xyz",
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CANVAS_LTI_ISS = ISS;
  process.env.CANVAS_LTI_CLIENT_ID = CLIENT_ID;
  process.env.CANVAS_LTI_STATE_SECRET = "A".repeat(44);
  process.env.CANVAS_LTI_PRIVATE_KEY = "dG9vbC1rZXk=";
  stubRuntime();
  fixture.handleLogin.mockResolvedValue(`${ISS}/api/lti/authorize?state=stub`);
});

describe("POST /api/lti/login", () => {
  it("redirects to the platform authorization URL", async () => {
    const response = await POST({
      request: new Request("https://portal.test/api/lti/login", {
        method: "POST",
        body: new URLSearchParams({ ...LOGIN_FORM, lti_deployment_id: "1:abc123" }),
      }),
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${ISS}/api/lti/authorize?state=stub`);
    expect(fixture.handleLogin).toHaveBeenCalledWith(
      expect.objectContaining({ lti_deployment_id: "1:abc123" }),
    );
  });

  it("accepts the legacy deployment_id field", async () => {
    const response = await POST({
      request: new Request("https://portal.test/api/lti/login", {
        method: "POST",
        body: new URLSearchParams({ ...LOGIN_FORM, deployment_id: "legacy-dep" }),
      }),
    });

    expect(response.status).toBe(302);
    expect(fixture.handleLogin).toHaveBeenCalledWith(
      expect.objectContaining({ lti_deployment_id: "legacy-dep" }),
    );
  });

  it("falls back to the sentinel when no deployment field is sent", async () => {
    const response = await POST({
      request: new Request("https://portal.test/api/lti/login", {
        method: "POST",
        body: new URLSearchParams(LOGIN_FORM),
      }),
    });

    expect(response.status).toBe(302);
    expect(fixture.handleLogin).toHaveBeenCalledWith(
      expect.objectContaining({ lti_deployment_id: "login-no-deployment" }),
    );
  });

  it("rejects a login from a different platform with an HTML error page", async () => {
    const response = await POST({
      request: new Request("https://portal.test/api/lti/login", {
        method: "POST",
        body: new URLSearchParams({ ...LOGIN_FORM, iss: "https://evil.test" }),
      }),
    });

    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(fixture.handleLogin).not.toHaveBeenCalled();
    expect(lastLog("warn")?.event).toBe("lti.flow_rejected");
  });

  it("logs unexpected login failures", async () => {
    fixture.getLtiRuntime.mockRejectedValue(new Error("database unavailable"));

    const response = await POST({
      request: new Request("https://portal.test/api/lti/login", {
        method: "POST",
        body: new URLSearchParams(LOGIN_FORM),
      }),
    });

    expect(response.status).toBe(500);
    expect(lastLog("error")?.event).toBe("lti.flow_failed");
  });
});

describe("GET /api/lti/login", () => {
  it("accepts query parameters per the OIDC spec", async () => {
    const query = new URLSearchParams({ ...LOGIN_FORM, lti_deployment_id: "1:abc123" });
    const response = await GET({
      request: new Request(`https://portal.test/api/lti/login?${query}`),
    });

    expect(response.status).toBe(302);
    expect(fixture.handleLogin).toHaveBeenCalled();
  });
});

describe("LTI entry gating", () => {
  it("returns 404 when the CANVAS_LTI_* env vars are unset", async () => {
    delete process.env.CANVAS_LTI_ISS;
    delete process.env.CANVAS_LTI_CLIENT_ID;
    delete process.env.CANVAS_LTI_STATE_SECRET;
    delete process.env.CANVAS_LTI_PRIVATE_KEY;

    const response = await POST({
      request: new Request("https://portal.test/api/lti/login", {
        method: "POST",
        body: new URLSearchParams(LOGIN_FORM),
      }),
    });

    expect(response.status).toBe(404);
    expect(fixture.getLtiRuntime).not.toHaveBeenCalled();
  });
});
