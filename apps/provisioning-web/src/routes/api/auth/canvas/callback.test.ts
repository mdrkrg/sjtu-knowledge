import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  consumeAuthorization: vi.fn(),
  canvasOAuthRedirectUri: vi.fn(() => "https://canvas.test/api/lti/authorize_redirect"),
  exchangeCanvasCode: vi.fn(),
  getCanvasTeacherProfile: vi.fn(),
  establishPortalSession: vi.fn(),
  bootstrapAdmins: vi.fn(),
  linkTransaction: vi.fn(),
}));

vi.mock("@/server/auth/oauth", () => ({
  canvasOAuthRedirectUri: fixture.canvasOAuthRedirectUri,
  consumeCanvasAuthorization: fixture.consumeAuthorization,
}));
vi.mock("@/server/auth/session", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...original,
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
      set: () => ({ where: () => ({ returning: fixture.linkTransaction }) }),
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

describe("Canvas OAuth callback route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixture.linkTransaction.mockResolvedValue([{ id: "transaction-1" }]);
  });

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

  it("replaces the previous portal session and clears both cookie jars", async () => {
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
        email: "alice@sjtu.edu.cn",
        displayName: "Alice",
        sisUserId: "1001",
      },
      { partitioned: false },
    );
    expect(response.headers.getSetCookie()).toEqual(cookies);
  });
});
