import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  select: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({
  getDatabase: () => ({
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

const alice = { canvasUserId: "42", email: "alice@sjtu.edu.cn", displayName: "Alice" };
const previousSessions = [{ id: "session-1", ...alice }];

function stubTransaction(sessions = previousSessions) {
  const set = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
  const returning = vi.fn();
  for (const session of sessions) returning.mockResolvedValueOnce([session]);
  returning.mockResolvedValue([]);
  const tx = {
    insert: vi.fn().mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) }),
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({ returning }),
    }),
    update: vi.fn().mockReturnValue({ set }),
  };
  fixture.transaction.mockImplementation(async (run: (client: typeof tx) => Promise<void>) =>
    run(tx),
  );
  return { ...tx, set };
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

  it("retires all presented sessions and clears temporary credentials on logout", async () => {
    const tx = stubTransaction();

    await deletePortalSession(duplicateCookieRequest());

    expect(tx.delete).toHaveBeenCalledTimes(2);
    expect(tx.set).toHaveBeenCalledWith({
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      completedAt: expect.any(Date),
    });
  });

  it("rebinds the same identity's credential without keeping its old session cookie", async () => {
    process.env.NODE_ENV = "production";
    const tx = stubTransaction();

    const established = await establishPortalSession(duplicateCookieRequest(), {
      ...alice,
      email: " ALICE@SJTU.EDU.CN ",
    });

    expect(tx.set).toHaveBeenCalledWith({ sessionId: established.session.id });
    expect(established.cookies).toEqual([
      clearPortalSessionCookie({ partitioned: false }),
      clearPortalSessionCookie(),
      portalSessionCookie(established.session.token),
    ]);
  });

  it.each([
    { ...alice, canvasUserId: "71" },
    { ...alice, email: "new@example.edu" },
  ])("clears temporary credentials when the new identity differs ($canvasUserId, $email)", async (identity) => {
    const tx = stubTransaction();

    const { session } = await establishPortalSession(duplicateCookieRequest(), identity);

    expect(tx.set).not.toHaveBeenCalledWith({ sessionId: session.id });
    expect(tx.set).toHaveBeenCalledWith({
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      completedAt: expect.any(Date),
    });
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
