import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  insert: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({
  getDatabase: () => ({ insert: fixture.insert, update: fixture.update }),
}));

import { consumeCanvasAuthorization, createCanvasAuthorization } from "./oauth";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CANVAS_BASE_URL = "https://canvas.example.edu";
  process.env.CANVAS_CLIENT_ID = "canvas-client";
  process.env.CANVAS_OAUTH_REDIRECT_URI = "https://portal.test/api/auth/canvas/callback";
});

describe("Canvas Authorization Session", () => {
  beforeEach(() => vi.clearAllMocks());

  it("binds one opaque state to the signed-in email and consumes it once", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });
    const authorization = await createCanvasAuthorization(
      { id: "11111111-1111-4111-8111-111111111111", email: "Alice@sjtu.edu.cn" },
      new Date("2026-08-20T00:00:00Z"),
    );
    expect(authorization.url.origin).toBe("https://canvas.example.edu");
    expect(authorization.url.searchParams.get("state")).toBe(authorization.state);
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ email: "alice@sjtu.edu.cn" }));

    const returning = vi.fn().mockResolvedValue([{ email: "alice@sjtu.edu.cn" }]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    fixture.update.mockReturnValue({ set });
    await expect(
      consumeCanvasAuthorization(authorization.state, new Date("2026-08-20T00:01:00Z")),
    ).resolves.toEqual({ email: "alice@sjtu.edu.cn" });
    expect(set).toHaveBeenCalledWith({ consumedAt: new Date("2026-08-20T00:01:00Z") });
  });
});
