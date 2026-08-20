import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  insert: vi.fn(),
  select: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({
  getDatabase: () => ({ insert: fixture.insert, select: fixture.select }),
}));

import { createPortalSession, portalSessionCookie, resolvePortalSession } from "./session";

describe("Portal session public boundary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates an opaque HttpOnly session and resolves its Canvas identity", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });
    const created = await createPortalSession(
      { canvasUserId: "42", email: "Alice@SJTU.EDU.CN", displayName: "Alice" },
      new Date("2026-08-20T00:00:00Z"),
    );
    expect(created.token).not.toContain("alice");
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        canvasUserId: "42",
        email: "alice@sjtu.edu.cn",
        displayName: "Alice",
      }),
    );
    expect(portalSessionCookie(created.token)).toContain("HttpOnly");

    const where = vi.fn().mockReturnValue({
      limit: vi.fn().mockResolvedValue([
        {
          id: "session-1",
          canvasUserId: "42",
          email: "alice@sjtu.edu.cn",
          displayName: "Alice",
          expiresAt: new Date("2026-08-21T00:00:00Z"),
        },
      ]),
    });
    fixture.select.mockReturnValue({ from: () => ({ where }) });
    const resolved = await resolvePortalSession(
      new Request("http://portal.test", {
        headers: { cookie: `provisioning_session=${created.token}` },
      }),
      new Date("2026-08-20T01:00:00Z"),
    );
    expect(resolved).toMatchObject({ canvasUserId: "42", email: "alice@sjtu.edu.cn" });
  });
});
