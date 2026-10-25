import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAuthSession } from "./api";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("authentication API client", () => {
  it("preserves the unlimited timeout of native fetch", async () => {
    vi.useFakeTimers();
    const session = {
      user: { id: "user-1", username: "teacher", email: "teacher@example.edu", avatar: "" },
      workspaces: [],
      expires_at: "2027-01-01T00:00:00.000Z",
      absolute_expires_at: "2027-01-02T00:00:00.000Z",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            setTimeout(() => resolve(Response.json({ success: true, data: session })), 10_001);
          }),
      ),
    );

    const request = fetchAuthSession();
    await vi.advanceTimersByTimeAsync(10_001);

    await expect(request).resolves.toEqual(session);
  });
});
