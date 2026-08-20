import { describe, expect, it, vi } from "vitest";
import { CanvasRequestError } from "@/server/canvas/client";
import { type CredentialCandidate, selectCanvasCredential } from "./canvas-credential";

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
      .mockRejectedValueOnce(new CanvasRequestError(401))
      .mockResolvedValueOnce(["course"]);
    await expect(selectCanvasCredential({ durable, temporary }, use)).resolves.toEqual({
      candidate: temporary,
      value: ["course"],
    });

    use.mockReset();
    use.mockRejectedValue(new CanvasRequestError(503));
    await expect(selectCanvasCredential({ durable, temporary }, use)).rejects.toMatchObject({
      status: 503,
    });
    expect(use).toHaveBeenCalledTimes(1);
  });
});
