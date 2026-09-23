import { CanvasApiError } from "@sjtu-knowledge/provisioning-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CredentialCandidate,
  loadCredentialCandidates,
  selectCanvasCredential,
} from "./canvas-credential";
import { encryptCredential } from "./credential-vault";

const fixture = vi.hoisted(() => ({
  update: vi.fn(),
  select: vi.fn(),
}));

vi.mock("../db/client", () => ({
  getDatabase: () => ({ update: fixture.update, select: fixture.select }),
}));

const durable: CredentialCandidate = {
  source: "durable",
  accessToken: "durable-access",
  refreshToken: "durable-refresh",
  expiresAt: null,
  transactionId: null,
};
const temporary: CredentialCandidate = {
  source: "temporary",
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

function mockDatabase(durableRows: unknown[], temporaryRows: unknown[]): void {
  fixture.update.mockReturnValue({
    set: () => ({ where: () => ({ returning: async () => [] }) }),
  });
  fixture.select
    .mockReturnValueOnce({
      from: () => ({ where: () => ({ limit: async () => durableRows }) }),
    })
    .mockReturnValueOnce({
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
    mockDatabase(
      [
        {
          encryptedAccessToken: encryptCredential("durable-access"),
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
      durable: { ...durable, expiresAt: new Date("2026-08-20T01:00:00Z") },
      temporary: { ...temporary },
      authorizationTransactionId: "oauth-1",
    });
  });

  it("reports a teacher without any Canvas credential", async () => {
    mockDatabase([], []);

    await expect(loadCredentialCandidates(identity)).resolves.toEqual({
      durable: null,
      temporary: null,
      authorizationTransactionId: null,
    });
  });
});

describe("Canvas credential selection", () => {
  it("reuses a durable credential without rotating it", async () => {
    const use = vi.fn(async () => ["course"]);
    await expect(selectCanvasCredential({ durable, temporary }, use)).resolves.toEqual({
      candidate: durable,
      value: ["course"],
    });
    expect(use).toHaveBeenCalledTimes(1);
    expect(use).toHaveBeenCalledWith("durable-access");
  });

  it("uses a temporary credential when no durable credential exists", async () => {
    const use = vi.fn(async () => ["course"]);
    await expect(selectCanvasCredential({ durable: null, temporary }, use)).resolves.toEqual({
      candidate: temporary,
      value: ["course"],
    });
  });

  it("falls back only when the durable credential returns 401", async () => {
    const use = vi
      .fn<(token: string) => Promise<string[]>>()
      .mockRejectedValueOnce(new CanvasApiError("Canvas request failed with 401", 401))
      .mockResolvedValueOnce(["course"]);
    await expect(selectCanvasCredential({ durable, temporary }, use)).resolves.toEqual({
      candidate: temporary,
      value: ["course"],
    });

    use.mockReset();
    use.mockRejectedValue(new CanvasApiError("Canvas request failed with 503", 503));
    await expect(selectCanvasCredential({ durable, temporary }, use)).rejects.toMatchObject({
      status: 503,
    });
    expect(use).toHaveBeenCalledTimes(1);
  });
});
