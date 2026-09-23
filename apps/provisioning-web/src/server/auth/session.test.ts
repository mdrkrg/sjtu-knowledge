import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  insert: vi.fn(),
  select: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({
  getDatabase: () => ({ insert: fixture.insert, select: fixture.select, delete: fixture.delete }),
}));

import {
  clearPortalSessionCookie,
  createPortalSession,
  portalSessionCookie,
  purgeExpiredPortalAuth,
  resolvePortalSession,
} from "./session";

describe("Portal session public boundary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates an opaque HttpOnly session and resolves its Canvas identity", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });
    const created = await createPortalSession(
      { canvasUserId: "42", email: "Alice@SJTU.EDU.CN", displayName: "Alice", sisUserId: "1001" },
      new Date("2026-08-20T00:00:00Z"),
    );
    expect(created.token).not.toContain("alice");
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        canvasUserId: "42",
        email: "alice@sjtu.edu.cn",
        displayName: "Alice",
        sisUserId: "1001",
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
          sisUserId: "1001",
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
    expect(resolved).toMatchObject({
      canvasUserId: "42",
      email: "alice@sjtu.edu.cn",
      sisUserId: "1001",
    });
  });
});

describe("Portal session cookie attributes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.NODE_ENV;
    delete process.env.SESSION_COOKIE_SAMESITE;
  });

  function setEnv(nodeEnv: string | undefined, sameSite?: string): void {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
    if (sameSite === undefined) delete process.env.SESSION_COOKIE_SAMESITE;
    else process.env.SESSION_COOKIE_SAMESITE = sameSite;
  }

  it("uses SameSite=None; Secure; Partitioned in production for Canvas iframes", () => {
    setEnv("production");
    expect(portalSessionCookie("token")).toBe(
      "provisioning_session=token; Path=/; HttpOnly; SameSite=None; Secure; Partitioned",
    );
    expect(clearPortalSessionCookie()).toContain("SameSite=None; Secure; Partitioned");
    expect(clearPortalSessionCookie()).toContain("Max-Age=0");
  });

  it("stores the top-level OAuth session unpartitioned in production", () => {
    setEnv("production");
    expect(portalSessionCookie("token", { partitioned: false })).toBe(
      "provisioning_session=token; Path=/; HttpOnly; SameSite=None; Secure",
    );
    expect(clearPortalSessionCookie({ partitioned: false })).toBe(
      "provisioning_session=; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    );
  });

  it("keeps SameSite=Lax without Secure in development", () => {
    setEnv("development");
    expect(portalSessionCookie("token")).toBe(
      "provisioning_session=token; Path=/; HttpOnly; SameSite=Lax",
    );
  });

  it("honors the SESSION_COOKIE_SAMESITE override and pairs None with Secure", () => {
    setEnv("development", "None");
    expect(portalSessionCookie("token")).toBe(
      "provisioning_session=token; Path=/; HttpOnly; SameSite=None; Secure; Partitioned",
    );
    expect(clearPortalSessionCookie()).toContain("SameSite=None; Secure; Partitioned");
  });

  it("normalizes the case of the SESSION_COOKIE_SAMESITE override", () => {
    setEnv("development", "none");
    expect(portalSessionCookie("token")).toBe(
      "provisioning_session=token; Path=/; HttpOnly; SameSite=None; Secure; Partitioned",
    );
  });

  it("ignores an invalid override and falls back to the environment default", () => {
    setEnv("production", "bogus");
    expect(portalSessionCookie("token")).toContain("SameSite=None; Secure; Partitioned");
  });
});

describe("Portal auth purge", () => {
  beforeEach(() => vi.clearAllMocks());

  it("removes expired sessions and aged-out OAuth transactions", async () => {
    const sessionWhere = vi.fn().mockReturnValue({ returning: async () => [{ id: "s1" }] });
    const transactionWhere = vi.fn().mockReturnValue({ returning: async () => [{ id: "t1" }] });
    fixture.delete
      .mockReturnValueOnce({ where: sessionWhere })
      .mockReturnValueOnce({ where: transactionWhere });

    await expect(purgeExpiredPortalAuth(new Date("2026-09-15T00:00:00Z"))).resolves.toBeUndefined();

    expect(fixture.delete).toHaveBeenCalledTimes(2);
    expect(sessionWhere).toHaveBeenCalledWith(expect.anything());
    expect(transactionWhere).toHaveBeenCalledWith(expect.anything());
  });
});
