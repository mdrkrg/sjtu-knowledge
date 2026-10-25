import type { LTI13JwtPayload } from "@lti-tool/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LtiRuntime } from "@/server/auth/lti/launch-flow";

const fixture = vi.hoisted(() => ({
  getLtiRuntime: vi.fn(),
  verifyLaunch: vi.fn(),
  listDeployments: vi.fn(),
  addDeployment: vi.fn(),
  createPortalSession: vi.fn(),
  portalSessionCookie: vi.fn(),
  establishPortalSession: vi.fn(),
}));

vi.mock("@/server/auth/lti/tool", () => ({ getLtiRuntime: fixture.getLtiRuntime }));
vi.mock("@/server/auth/session", () => ({
  createPortalSession: fixture.createPortalSession,
  portalSessionCookie: fixture.portalSessionCookie,
  establishPortalSession: fixture.establishPortalSession,
}));
vi.mock("@/server/logger", async () => {
  const { mockPortalLogger } = await import("@/server/test-support/logger");
  return mockPortalLogger();
});

import { lastLog } from "@/server/test-support/logger";
import { POST } from "./launch";

const ISS = "https://canvas.test";
const CLIENT_ID = "10000000000001";

/** Contract: entering revokes the previous session and clears both cookie jars. */
const ESTABLISHED_COOKIES = [
  "provisioning_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
  "provisioning_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
  "provisioning_session=session-token; Path=/; HttpOnly; SameSite=Lax",
];

function platformPayload(overrides?: Partial<LTI13JwtPayload>): LTI13JwtPayload {
  return {
    iss: ISS,
    sub: "5f6a9c1e-3a55-4a52-9e0f-4a4b4c4d4e4f",
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 300,
    iat: Math.floor(Date.now() / 1000),
    nonce: "nonce-1",
    name: "王明",
    given_name: "明",
    email: "WangMing@sjtu.edu.cn",
    "https://purl.imsglobal.org/spec/lti/claim/message_type": "LtiResourceLinkRequest",
    "https://purl.imsglobal.org/spec/lti/claim/version": "1.3.0",
    "https://purl.imsglobal.org/spec/lti/claim/deployment_id": "1:abc123",
    "https://purl.imsglobal.org/spec/lti/claim/target_link_uri": "https://portal.test/courses",
    "https://purl.imsglobal.org/spec/lti/claim/custom": {
      user_id: "420000000000042",
      sis_user_id: "20260001",
    },
    ...overrides,
  };
}

function stubRuntime(): void {
  fixture.listDeployments.mockResolvedValue([]);
  fixture.addDeployment.mockResolvedValue("deployment-row-id");
  const runtime = {
    tool: { verifyLaunch: fixture.verifyLaunch },
    storage: {
      listDeployments: fixture.listDeployments,
      addDeployment: fixture.addDeployment,
    },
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

function launchRequest(payload?: LTI13JwtPayload): { request: Request; idToken: string } {
  if (payload) fixture.verifyLaunch.mockResolvedValue(payload);
  // completeCanvasLaunch only decodes (never verifies) the token to read the
  // deployment claim, so a hand-rolled JWT shape is enough here.
  const encode = (value: string) =>
    btoa(value).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const idToken = `${encode(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${encode(
    JSON.stringify({
      iss: ISS,
      aud: CLIENT_ID,
      "https://purl.imsglobal.org/spec/lti/claim/deployment_id": "1:abc123",
    }),
  )}.unsigned`;
  return {
    request: new Request("https://portal.test/api/lti/launch", {
      method: "POST",
      body: new URLSearchParams({ id_token: idToken, state: "state-token" }),
    }),
    idToken,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("BASE_URL", "/");
  process.env.CANVAS_LTI_ISS = ISS;
  process.env.CANVAS_LTI_CLIENT_ID = CLIENT_ID;
  process.env.CANVAS_LTI_STATE_SECRET = "A".repeat(44);
  process.env.CANVAS_LTI_PRIVATE_KEY = "dG9vbC1rZXk=";
  stubRuntime();
  fixture.verifyLaunch.mockResolvedValue(platformPayload());
  fixture.createPortalSession.mockResolvedValue({ token: "session-token", id: "s1" });
  fixture.portalSessionCookie.mockReturnValue("provisioning_session=session-token");
  fixture.establishPortalSession.mockResolvedValue({
    session: { token: "session-token", id: "s1" },
    cookies: ESTABLISHED_COOKIES,
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("POST /api/lti/launch", () => {
  it("replaces any previous portal session and redirects to the course center", async () => {
    const { request } = launchRequest();
    const response = await POST({ request });

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/courses");
    expect(response.headers.getSetCookie()).toEqual(ESTABLISHED_COOKIES);
    expect(fixture.establishPortalSession).toHaveBeenCalledWith(request, {
      canvasUserId: "420000000000042",
      email: "WangMing@sjtu.edu.cn",
      displayName: "王明",
      sisUserId: "20260001",
      ltiSub: "5f6a9c1e-3a55-4a52-9e0f-4a4b4c4d4e4f",
    });
  });

  it("redirects a launch inside a non-root application base", async () => {
    vi.stubEnv("BASE_URL", "/provisioning/");

    const response = await POST(launchRequest());

    expect(response.headers.get("location")).toBe("/provisioning/courses");
  });

  it("records the token deployment only after verification", async () => {
    const { request, idToken } = launchRequest();

    await POST({ request });

    expect(fixture.verifyLaunch).toHaveBeenCalledWith(idToken, "state-token");
    expect(fixture.addDeployment).toHaveBeenCalledWith("client-row-id", {
      deploymentId: "1:abc123",
      name: "auto-captured",
    });
    const verifyOrder = fixture.verifyLaunch.mock.invocationCallOrder[0] ?? 0;
    const addOrder = fixture.addDeployment.mock.invocationCallOrder[0] ?? 0;
    expect(verifyOrder).toBeLessThan(addOrder);
  });

  it("falls back to the LTI sub when the custom user_id field is absent", async () => {
    const payload = platformPayload();
    payload["https://purl.imsglobal.org/spec/lti/claim/custom"] = undefined;
    const { request } = launchRequest(payload);

    await POST({ request });

    expect(fixture.establishPortalSession).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ canvasUserId: "5f6a9c1e-3a55-4a52-9e0f-4a4b4c4d4e4f" }),
    );
  });

  it("uses the email local identity for display name when name claims are absent", async () => {
    const payload = platformPayload({ name: undefined, given_name: undefined });
    const { request } = launchRequest(payload);

    await POST({ request });

    expect(fixture.establishPortalSession).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ displayName: "WangMing@sjtu.edu.cn" }),
    );
  });

  it("rejects a launch without an email claim with an HTML error page", async () => {
    const response = await POST(launchRequest(platformPayload({ email: undefined })));

    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(fixture.establishPortalSession).not.toHaveBeenCalled();
  });

  it("rejects a launch that fails verification", async () => {
    fixture.verifyLaunch.mockRejectedValue(new Error("Nonce mismatch"));

    const response = await POST(launchRequest());

    expect(response.status).toBe(400);
    expect(fixture.establishPortalSession).not.toHaveBeenCalled();
    expect(fixture.addDeployment).not.toHaveBeenCalled();
  });

  it("logs flow rejections and unexpected failures", async () => {
    fixture.verifyLaunch.mockRejectedValue(new Error("Nonce mismatch"));
    await POST(launchRequest());

    expect(lastLog("warn")?.event).toBe("lti.flow_rejected");
    expect(lastLog("warn")?.fields.err).toMatchObject({ message: "Nonce mismatch" });

    fixture.getLtiRuntime.mockRejectedValue(new Error("database unavailable"));
    await POST(launchRequest());

    expect(lastLog("error")?.event).toBe("lti.flow_failed");
    expect(lastLog("error")?.fields.err).toMatchObject({ message: "database unavailable" });
  });

  it("returns 404 when the CANVAS_LTI_* env vars are unset", async () => {
    delete process.env.CANVAS_LTI_ISS;
    delete process.env.CANVAS_LTI_CLIENT_ID;
    delete process.env.CANVAS_LTI_STATE_SECRET;
    delete process.env.CANVAS_LTI_PRIVATE_KEY;

    const response = await POST(launchRequest());

    expect(response.status).toBe(404);
    expect(fixture.getLtiRuntime).not.toHaveBeenCalled();
  });
});
