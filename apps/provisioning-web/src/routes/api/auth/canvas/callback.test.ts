import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  consumeAuthorization: vi.fn(),
  canvasOAuthRedirectUri: vi.fn(() => "https://canvas.test/api/lti/authorize_redirect"),
  exchangeCanvasCode: vi.fn(),
  getCanvasTeacherProfile: vi.fn(),
  resolveSessionOutcome: vi.fn(),
  establishPortalSession: vi.fn(),
  bootstrapAdmins: vi.fn(),
  linkTransaction: vi.fn(),
  updateSet: vi.fn(),
}));

vi.mock("@/server/auth/oauth", () => ({
  canvasOAuthRedirectUri: fixture.canvasOAuthRedirectUri,
  consumeCanvasAuthorization: fixture.consumeAuthorization,
}));
vi.mock("@/server/auth/session", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...original,
    resolvePortalSessionOutcome: fixture.resolveSessionOutcome,
    establishPortalSession: fixture.establishPortalSession,
  };
});
vi.mock("@/server/auth/credential-vault", () => ({
  encryptCredential: (value: string) => `encrypted:${value}`,
}));
vi.mock("@/server/canvas/client", () => ({
  exchangeCanvasCode: fixture.exchangeCanvasCode,
  getCanvasTeacherProfile: fixture.getCanvasTeacherProfile,
}));
vi.mock("@/server/db/client", () => ({
  getDatabase: () => ({
    update: () => ({
      set: (values: Record<string, unknown>) => {
        fixture.updateSet(values);
        return { where: () => ({ returning: fixture.linkTransaction }) };
      },
    }),
  }),
}));
vi.mock("@/server/db/portal-repositories", () => ({
  PortalAdminRepository: class {
    bootstrapAdmins = fixture.bootstrapAdmins;
  },
}));
vi.mock("@/server/logger", async () => {
  const { mockPortalLogger } = await import("@/server/test-support/logger");
  return mockPortalLogger();
});

import { lastLog } from "@/server/test-support/logger";
import { GET } from "./callback";

function callbackRequest(search: string): Parameters<typeof GET>[0] {
  return { request: new Request(`http://localhost/api/auth/canvas/callback${search}`) };
}

const identity = {
  id: "session-1",
  canvasUserId: "42",
  email: "alice@sjtu.edu.cn",
  displayName: "Alice",
  sisUserId: "1001",
};

describe("Canvas OAuth callback route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BASE_URL", "/");
    fixture.linkTransaction.mockResolvedValue([{ id: "transaction-1" }]);
  });

  afterEach(() => vi.unstubAllEnvs());

  it("reports a cancelled authorization and logs the Canvas error", async () => {
    const response = await GET(
      callbackRequest("?error=access_denied&error_description=The+user+denied+the+request"),
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/?error=canvas_access_denied");
    expect(fixture.consumeAuthorization).not.toHaveBeenCalled();
    expect(lastLog("info")).toMatchObject({
      event: "oauth.callback_received",
      fields: {
        hasState: false,
        hasCode: false,
        error: "access_denied",
        queryKeys: ["error", "error_description"],
      },
    });
  });

  it("reports other Canvas authorization errors distinctly", async () => {
    const response = await GET(callbackRequest("?error=invalid_scope"));

    expect(response.headers.get("location")).toBe("/?error=canvas_authorization_error");
    expect(fixture.consumeAuthorization).not.toHaveBeenCalled();
  });

  it("still reports a genuinely incomplete callback", async () => {
    const response = await GET(callbackRequest(""));

    expect(response.headers.get("location")).toBe("/?error=invalid_callback");
  });

  it("keeps callback failures inside a non-root application base", async () => {
    vi.stubEnv("BASE_URL", "/provisioning/");

    const response = await GET(callbackRequest(""));

    expect(response.headers.get("location")).toBe("/provisioning/?error=invalid_callback");
  });

  it("binds the credential to the LTI session without writing a cookie", async () => {
    fixture.consumeAuthorization.mockResolvedValue({ id: "transaction-1", intendedCourseId: 7 });
    fixture.exchangeCanvasCode.mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: new Date("2026-09-01T00:00:00Z"),
    });
    fixture.getCanvasTeacherProfile.mockResolvedValue({
      id: 42,
      primaryEmail: "Alice@SJTU.EDU.CN",
      displayName: "Alice",
      sisUserId: "1001",
    });
    fixture.resolveSessionOutcome.mockResolvedValue({ status: "resolved", identity });

    const response = await GET(callbackRequest("?state=signed-state&code=code-1"));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/courses?authorize=7#course-7");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(fixture.establishPortalSession).not.toHaveBeenCalled();
    expect(fixture.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "session-1",
        canvasUserId: "42",
        email: "alice@sjtu.edu.cn",
        encryptedAccessToken: "encrypted:access",
        encryptedRefreshToken: "encrypted:refresh",
      }),
    );
    expect(fixture.bootstrapAdmins).toHaveBeenCalled();
    expect(lastLog("info")).toMatchObject({
      event: "oauth.transaction_linked",
      fields: { sessionId: "session-1", boundToExistingSession: true },
    });
  });

  it("fails closed and discards tokens when the session identity differs", async () => {
    fixture.consumeAuthorization.mockResolvedValue({ id: "transaction-1", intendedCourseId: null });
    fixture.exchangeCanvasCode.mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
    });
    fixture.getCanvasTeacherProfile.mockResolvedValue({
      id: 99,
      primaryEmail: "someone.else@sjtu.edu.cn",
      displayName: "Somebody",
      sisUserId: null,
    });
    fixture.resolveSessionOutcome.mockResolvedValue({ status: "resolved", identity });

    const response = await GET(callbackRequest("?state=signed-state&code=code-1"));

    expect(response.headers.get("location")).toBe("/?error=canvas_identity_mismatch");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(fixture.establishPortalSession).not.toHaveBeenCalled();
    expect(fixture.linkTransaction).not.toHaveBeenCalled();
    expect(fixture.updateSet).toHaveBeenCalledWith({
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      completedAt: expect.any(Date),
    });
    expect(lastLog("warn")).toMatchObject({ event: "oauth.identity_mismatch" });
  });

  it("fails closed when a session cookie is present but unresolvable", async () => {
    fixture.consumeAuthorization.mockResolvedValue({ id: "transaction-1", intendedCourseId: null });
    fixture.exchangeCanvasCode.mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
    });
    fixture.getCanvasTeacherProfile.mockResolvedValue({
      id: 42,
      primaryEmail: "alice@sjtu.edu.cn",
      displayName: "Alice",
      sisUserId: "1001",
    });
    fixture.resolveSessionOutcome.mockResolvedValue({ status: "missing", reason: "expired" });

    const response = await GET(callbackRequest("?state=signed-state&code=code-1"));

    expect(response.headers.get("location")).toBe("/?error=session_required");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(fixture.establishPortalSession).not.toHaveBeenCalled();
    expect(fixture.linkTransaction).not.toHaveBeenCalled();
    expect(fixture.updateSet).toHaveBeenCalledWith({
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      completedAt: expect.any(Date),
    });
    expect(lastLog("warn")).toMatchObject({
      event: "oauth.portal_session_unresolvable",
      fields: { reason: "expired" },
    });
  });

  it("establishes a top-level session only when the request has no cookie at all", async () => {
    fixture.consumeAuthorization.mockResolvedValue({ id: "transaction-1", intendedCourseId: null });
    fixture.exchangeCanvasCode.mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
    });
    fixture.getCanvasTeacherProfile.mockResolvedValue({
      id: 42,
      primaryEmail: "Alice@SJTU.EDU.CN",
      displayName: "Alice",
      sisUserId: "1001",
    });
    fixture.resolveSessionOutcome.mockResolvedValue({ status: "missing", reason: "no_cookie" });
    const cookies = [
      "provisioning_session=; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=0",
      "provisioning_session=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0",
      "provisioning_session=session-token; Path=/; HttpOnly; SameSite=None; Secure",
    ];
    fixture.establishPortalSession.mockResolvedValue({
      session: { id: "session-1", token: "session-token" },
      cookies,
    });

    const response = await GET(callbackRequest("?state=signed-state&code=code-1"));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/courses");
    expect(fixture.establishPortalSession).toHaveBeenCalledWith(
      expect.any(Request),
      {
        canvasUserId: "42",
        email: "Alice@SJTU.EDU.CN",
        displayName: "Alice",
        sisUserId: "1001",
      },
      { partitioned: false },
    );
    expect(response.headers.getSetCookie()).toEqual(cookies);
    expect(fixture.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "session-1", email: "alice@sjtu.edu.cn" }),
    );
  });
});
