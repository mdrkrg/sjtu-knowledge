import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  insert: vi.fn(),
  select: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({
  getDatabase: () => ({
    insert: fixture.insert,
    select: fixture.select,
    transaction: fixture.transaction,
  }),
}));

import {
  clearPortalSessionCookie,
  deletePortalSession,
  establishPortalSession,
  portalAuthRequiredResponse,
  portalSessionCookie,
  resolvePortalSession,
} from "./session";

const duplicateCookieRequest = () =>
  new Request("https://portal.test/courses", {
    headers: {
      cookie: "provisioning_session=first-token; provisioning_session=second-token",
    },
  });

function stubTransaction(returnedIds: string[] = ["session-1"]): {
  delete: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
} {
  const tx = {
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue(returnedIds.map((id) => ({ id }))),
      }),
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
    }),
  };
  fixture.transaction.mockImplementation(async (run: (client: typeof tx) => Promise<void>) =>
    run(tx),
  );
  return tx;
}

describe("portal session replacement contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.NODE_ENV;
    delete process.env.SESSION_COOKIE_SAMESITE;
  });

  it("fails closed when the request presents more than one distinct session token", async () => {
    fixture.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: "session-1",
              canvasUserId: "42",
              email: "alice@sjtu.edu.cn",
              displayName: "Alice",
              sisUserId: null,
              expiresAt: new Date(Date.now() + 60_000),
            },
          ],
        }),
      }),
    });

    await expect(resolvePortalSession(duplicateCookieRequest())).resolves.toBeNull();
  });

  it("ignores a malformed session cookie instead of throwing", async () => {
    const request = new Request("https://portal.test/courses", {
      headers: { cookie: "provisioning_session=%" },
    });

    await expect(resolvePortalSession(request)).resolves.toBeNull();
  });

  it("deletes every session presented by the request before replacing it", async () => {
    const tx = stubTransaction();

    await deletePortalSession(duplicateCookieRequest());

    expect(tx.delete).toHaveBeenCalledTimes(2);
  });

  it("revokes the previous session and clears both cookie jars when establishing one", async () => {
    process.env.NODE_ENV = "production";
    const tx = stubTransaction();
    const values = vi.fn().mockResolvedValue(undefined);
    fixture.insert.mockReturnValue({ values });

    const established = await establishPortalSession(duplicateCookieRequest(), {
      canvasUserId: "42",
      email: "alice@sjtu.edu.cn",
      displayName: "Alice",
      sisUserId: null,
    });

    expect(tx.delete).toHaveBeenCalledTimes(2);
    expect(established.cookies).toEqual([
      clearPortalSessionCookie({ partitioned: false }),
      clearPortalSessionCookie(),
      portalSessionCookie(established.session.token),
    ]);
  });

  it("answers a missing or ambiguous session with authentication required and both clears", () => {
    process.env.NODE_ENV = "production";

    const response = portalAuthRequiredResponse();

    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toEqual([
      clearPortalSessionCookie({ partitioned: false }),
      clearPortalSessionCookie(),
    ]);
  });
});
