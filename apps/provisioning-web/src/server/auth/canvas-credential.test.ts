import { CanvasApiError } from "@sjtu-knowledge/provisioning-core";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadCredentialCandidates, selectCanvasCredential } from "./canvas-credential";
import { decryptCredential, encryptCredential } from "./credential-vault";

const fixture = vi.hoisted(() => ({
  update: vi.fn(),
  select: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  returning: vi.fn(),
}));

const canvas = vi.hoisted(() => ({ refreshCanvasCredential: vi.fn() }));

vi.mock("../db/client", () => ({
  getDatabase: () => ({ update: fixture.update, select: fixture.select }),
}));

vi.mock(import("@/server/canvas/client"), async (importOriginal) => ({
  ...(await importOriginal()),
  refreshCanvasCredential: canvas.refreshCanvasCredential,
}));

const durable = {
  source: "durable" as const,
  encryptedAccessToken: "original-ciphertext",
  accessToken: "durable-access",
  refreshToken: "durable-refresh",
  expiresAt: null,
  transactionId: null,
};
const temporary = {
  source: "temporary" as const,
  accessToken: "temporary-access",
  refreshToken: "temporary-refresh",
  expiresAt: new Date("2026-08-20T01:00:00Z"),
  transactionId: "oauth-1",
};

const identity = {
  id: "session-A",
  canvasUserId: "42",
  email: "teacher@sjtu.edu.cn",
  displayName: "Teacher",
  sisUserId: null,
};

const EMAIL = "teacher@sjtu.edu.cn";
const unauthorized = new CanvasApiError("Canvas request failed with 401", 401);
const renewed = { accessToken: "renewed-access", refreshToken: "durable-refresh", expiresAt: null };

function mockDurableQuery(rows: unknown[]): void {
  fixture.select.mockReturnValueOnce({
    from: () => ({ where: () => ({ limit: async () => rows }) }),
  });
}

function mockCandidatesQuery(durableRows: unknown[], temporaryRows: unknown[]): void {
  fixture.update.mockReturnValue({
    set: () => ({ where: () => ({ returning: async () => [] }) }),
  });
  mockDurableQuery(durableRows);
  fixture.select.mockReturnValueOnce({
    from: () => ({
      where: () => ({
        orderBy: () => ({ limit: async () => temporaryRows }),
      }),
    }),
  });
}

describe("loadCredentialCandidates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.VAULT_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");
  });

  it("maps the durable token and the latest identity-matched authorization", async () => {
    const encryptedAccessToken = encryptCredential("durable-access");
    mockCandidatesQuery(
      [
        {
          encryptedAccessToken,
          encryptedRefreshToken: encryptCredential("durable-refresh"),
          expiresAt: new Date("2026-08-20T01:00:00Z"),
        },
      ],
      [
        {
          id: "oauth-1",
          encryptedAccessToken: encryptCredential("temporary-access"),
          encryptedRefreshToken: encryptCredential("temporary-refresh"),
          accessTokenExpiresAt: new Date("2026-08-20T01:00:00Z"),
        },
      ],
    );

    await expect(loadCredentialCandidates(identity)).resolves.toEqual({
      durable: { ...durable, encryptedAccessToken, expiresAt: new Date("2026-08-20T01:00:00Z") },
      temporary: { ...temporary },
      authorizationTransactionId: "oauth-1",
    });
  });

  it("reports a teacher without any Canvas credential", async () => {
    mockCandidatesQuery([], []);

    await expect(loadCredentialCandidates(identity)).resolves.toEqual({
      durable: null,
      temporary: null,
      authorizationTransactionId: null,
    });
  });
});

describe("Canvas credential selection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.VAULT_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");
    fixture.update.mockReturnValue({ set: fixture.set });
    fixture.set.mockReturnValue({ where: fixture.where });
    fixture.where.mockReturnValue({ returning: fixture.returning });
    fixture.returning.mockResolvedValue([{ teacherEmail: EMAIL }]);
  });

  it("reuses a durable credential without rotating it", async () => {
    const use = vi.fn(async () => ["course"]);
    await expect(selectCanvasCredential({ durable, temporary }, EMAIL, use)).resolves.toEqual({
      candidate: durable,
      value: ["course"],
    });
    expect(use).toHaveBeenCalledTimes(1);
    expect(use).toHaveBeenCalledWith("durable-access");
    expect(canvas.refreshCanvasCredential).not.toHaveBeenCalled();
  });

  it("uses a temporary credential when no durable credential exists", async () => {
    const use = vi.fn(async () => ["course"]);
    await expect(selectCanvasCredential({ durable: null, temporary }, EMAIL, use)).resolves.toEqual(
      {
        candidate: temporary,
        value: ["course"],
      },
    );
    expect(canvas.refreshCanvasCredential).not.toHaveBeenCalled();
  });

  it("refreshes an expired durable credential once and writes it back", async () => {
    const refreshed = { ...renewed, expiresAt: new Date("2026-08-20T02:00:00Z") };
    canvas.refreshCanvasCredential.mockResolvedValue(refreshed);
    const use = vi
      .fn<(token: string) => Promise<string[]>>()
      .mockRejectedValueOnce(unauthorized)
      .mockResolvedValueOnce(["course"]);

    await expect(selectCanvasCredential({ durable, temporary }, EMAIL, use)).resolves.toEqual({
      candidate: {
        ...durable,
        ...refreshed,
        encryptedAccessToken: expect.any(String),
      },
      value: ["course"],
    });
    expect(canvas.refreshCanvasCredential).toHaveBeenCalledTimes(1);
    expect(canvas.refreshCanvasCredential).toHaveBeenCalledWith("durable-refresh");
    expect(use).toHaveBeenNthCalledWith(1, "durable-access");
    expect(use).toHaveBeenNthCalledWith(2, "renewed-access");
    expect(fixture.set).toHaveBeenCalledTimes(1);
    const [row] = fixture.set.mock.calls[0] ?? [];
    expect(decryptCredential(row.encryptedAccessToken)).toBe("renewed-access");
    expect(decryptCredential(row.encryptedRefreshToken)).toBe("durable-refresh");
    expect(row).toMatchObject({
      expiresAt: refreshed.expiresAt,
      lastRefreshedAt: expect.any(Date),
    });
    expect(new PgDialect().sqlToQuery(fixture.where.mock.calls[0]?.[0])).toMatchObject({
      sql: '("tokens"."teacher_email" = $1 and "tokens"."encrypted_access_token" = $2)',
      params: [EMAIL, durable.encryptedAccessToken],
    });
  });

  it("uses the newer authorization if the conditional write loses the race", async () => {
    canvas.refreshCanvasCredential.mockResolvedValue(renewed);
    fixture.returning.mockResolvedValue([]);
    mockDurableQuery([
      {
        encryptedAccessToken: encryptCredential("new-auth-access"),
        encryptedRefreshToken: encryptCredential("new-auth-refresh"),
        expiresAt: null,
      },
    ]);
    const use = vi.fn().mockRejectedValueOnce(unauthorized).mockResolvedValueOnce(["course"]);

    await expect(selectCanvasCredential({ durable, temporary }, EMAIL, use)).resolves.toMatchObject(
      {
        candidate: {
          source: "durable",
          accessToken: "new-auth-access",
          refreshToken: "new-auth-refresh",
        },
        value: ["course"],
      },
    );
    expect(use).toHaveBeenNthCalledWith(2, "new-auth-access");
    expect(canvas.refreshCanvasCredential).toHaveBeenCalledTimes(1);
  });

  it("does not resurrect a removed durable row or use its refresh result", async () => {
    canvas.refreshCanvasCredential.mockResolvedValue(renewed);
    fixture.returning.mockResolvedValue([]);
    mockDurableQuery([]);
    const use = vi.fn().mockRejectedValueOnce(unauthorized).mockResolvedValueOnce(["course"]);

    await expect(selectCanvasCredential({ durable, temporary }, EMAIL, use)).resolves.toEqual({
      candidate: temporary,
      value: ["course"],
    });
    expect(use).toHaveBeenNthCalledWith(2, temporary.accessToken);
  });

  it("falls back without refreshing when the durable token lacks scopes", async () => {
    const error = new CanvasApiError("Insufficient scopes on access token.", 403);
    const use = vi
      .fn<(token: string) => Promise<string[]>>()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(["course"]);

    await expect(selectCanvasCredential({ durable, temporary }, EMAIL, use)).resolves.toEqual({
      candidate: temporary,
      value: ["course"],
    });
    expect(use).toHaveBeenNthCalledWith(2, "temporary-access");
    expect(canvas.refreshCanvasCredential).not.toHaveBeenCalled();
  });

  it("preserves the scope error when no temporary credential is available", async () => {
    const error = new CanvasApiError("Insufficient scopes on access token.", 403);
    const use = vi.fn().mockRejectedValue(error);
    await expect(selectCanvasCredential({ durable, temporary: null }, EMAIL, use)).rejects.toBe(
      error,
    );
    expect(canvas.refreshCanvasCredential).not.toHaveBeenCalled();
  });

  it("falls back to the temporary credential when the refresh grant is invalid", async () => {
    canvas.refreshCanvasCredential.mockRejectedValue(
      new CanvasApiError("refresh rejected", 400, "invalid_grant"),
    );
    const use = vi
      .fn<(token: string) => Promise<string[]>>()
      .mockRejectedValueOnce(unauthorized)
      .mockResolvedValueOnce(["course"]);

    await expect(selectCanvasCredential({ durable, temporary }, EMAIL, use)).resolves.toEqual({
      candidate: temporary,
      value: ["course"],
    });
    expect(use).toHaveBeenNthCalledWith(2, "temporary-access");
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it.each([
    unauthorized,
    new CanvasApiError("Insufficient scopes on access token.", 403),
  ])("falls back when the refreshed token is explicitly rejected: $message", async (error) => {
    canvas.refreshCanvasCredential.mockResolvedValue(renewed);
    const use = vi
      .fn<(token: string) => Promise<string[]>>()
      .mockRejectedValueOnce(unauthorized)
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(["course"]);

    await expect(selectCanvasCredential({ durable, temporary }, EMAIL, use)).resolves.toEqual({
      candidate: temporary,
      value: ["course"],
    });
    expect(use).toHaveBeenNthCalledWith(3, "temporary-access");
    expect(canvas.refreshCanvasCredential).toHaveBeenCalledTimes(1);
  });

  it("fails without a temporary credential when the refresh is rejected", async () => {
    canvas.refreshCanvasCredential.mockRejectedValue(
      new CanvasApiError("refresh rejected", 400, "invalid_grant"),
    );
    const use = vi.fn().mockRejectedValue(unauthorized);

    await expect(
      selectCanvasCredential({ durable, temporary: null }, EMAIL, use),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("does not refresh or fall back when the durable credential gets a transient failure", async () => {
    const use = vi
      .fn<(token: string) => Promise<string[]>>()
      .mockRejectedValueOnce(new CanvasApiError("Canvas request failed with 503", 503))
      .mockResolvedValueOnce(["course"]);

    await expect(selectCanvasCredential({ durable, temporary }, EMAIL, use)).rejects.toMatchObject({
      status: 503,
    });
    expect(use).toHaveBeenCalledTimes(1);
    expect(canvas.refreshCanvasCredential).not.toHaveBeenCalled();
  });
});
