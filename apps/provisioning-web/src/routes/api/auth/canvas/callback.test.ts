import { describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ consumeAuthorization: vi.fn() }));

vi.mock("@/server/auth/oauth", () => ({
  canvasOAuthRedirectUri: vi.fn(),
  consumeCanvasAuthorization: fixture.consumeAuthorization,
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
});
