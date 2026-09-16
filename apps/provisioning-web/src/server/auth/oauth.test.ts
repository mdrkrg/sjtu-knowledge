import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({
  getDatabase: () => ({
    insert: fixture.insert,
    update: fixture.update,
    delete: fixture.delete,
  }),
}));

import {
  canvasOAuthRedirectUri,
  consumeCanvasAuthorization,
  createCanvasAuthorization,
} from "./oauth";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CANVAS_BASE_URL = "https://canvas.example.edu";
  process.env.CANVAS_CLIENT_ID = "canvas-client";
  process.env.CANVAS_OAUTH_REDIRECT_URI = "https://portal.test/api/auth/canvas/callback";
  delete process.env.CANVAS_OAUTH_SCOPE;
});

describe("Canvas Authorization Session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixture.delete.mockReturnValue({
      where: vi.fn().mockReturnValue({ returning: async () => [] }),
    });
  });

  it("purges stale portal auth rows when a login starts", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });
    await createCanvasAuthorization(new Date("2026-08-20T00:00:00Z"));
    expect(fixture.delete).toHaveBeenCalledTimes(2);
  });

  it("exposes the registered redirect URI for both the start and the callback", () => {
    expect(canvasOAuthRedirectUri()).toBe("https://portal.test/api/auth/canvas/callback");
  });

  it("fails fast when the registered redirect URI is missing", () => {
    delete process.env.CANVAS_OAUTH_REDIRECT_URI;
    expect(() => canvasOAuthRedirectUri()).toThrow("CANVAS_OAUTH_REDIRECT_URI is required");
  });

  it("sends the registered redirect URI in the authorization request", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });
    const authorization = await createCanvasAuthorization(new Date("2026-08-20T00:00:00Z"));
    expect(authorization.url.searchParams.get("redirect_uri")).toBe(canvasOAuthRedirectUri());
  });

  it("requests the configured scopes, which Canvas requires when the key enforces them", async () => {
    process.env.CANVAS_OAUTH_SCOPE =
      "url:GET|/api/v1/users/:user_id/profile url:GET|/api/v1/courses";
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });

    const authorization = await createCanvasAuthorization(new Date("2026-08-20T00:00:00Z"));

    expect(authorization.url.searchParams.get("scope")).toBe(
      "url:GET|/api/v1/users/:user_id/profile url:GET|/api/v1/courses",
    );
  });

  it("defaults to the portal's read scopes when none are configured", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });

    const authorization = await createCanvasAuthorization(new Date("2026-08-20T00:00:00Z"));

    expect(authorization.url.searchParams.get("scope")).toBe(
      "url:GET|/api/v1/users/:user_id/profile url:GET|/api/v1/courses",
    );
  });

  it("creates an unbound state and consumes it once", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });
    const authorization = await createCanvasAuthorization(new Date("2026-08-20T00:00:00Z"));
    expect(authorization.url.origin).toBe("https://canvas.example.edu");
    expect(authorization.url.searchParams.get("state")).toBe(authorization.state);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        stateHash: expect.any(String),
        expiresAt: new Date("2026-08-20T00:10:00Z"),
      }),
    );
    expect(values.mock.calls[0]?.[0]).not.toHaveProperty("sessionId");
    expect(values.mock.calls[0]?.[0]).not.toHaveProperty("email");

    const returning = vi.fn().mockResolvedValue([{ id: "oauth-1" }]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    fixture.update.mockReturnValue({ set });
    await expect(
      consumeCanvasAuthorization(authorization.state, new Date("2026-08-20T00:01:00Z")),
    ).resolves.toEqual({ id: "oauth-1" });
    expect(set).toHaveBeenCalledWith({ consumedAt: new Date("2026-08-20T00:01:00Z") });
  });
});
