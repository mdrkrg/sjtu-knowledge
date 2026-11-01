import { afterEach, describe, expect, it, vi } from "vitest";
import { pageSessionHeaders, resetPageSession } from "@/lib/session-context";
import { fetchAuthSession } from "./api";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetPageSession();
});

const session = {
  session_id: "session-1",
  user: { id: "user-1", username: "teacher", email: "teacher@example.edu", avatar: "" },
  workspaces: [],
  expires_at: "2027-01-01T00:00:00.000Z",
  absolute_expires_at: "2027-01-02T00:00:00.000Z",
};

describe("authentication API client", () => {
  it("preserves the unlimited timeout of native fetch", async () => {
    vi.useFakeTimers();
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

  it("binds the page to the session that authenticated it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ success: true, data: session })),
    );

    await fetchAuthSession();

    expect(pageSessionHeaders()).toEqual({ "X-App-Session-Id": "session-1" });
  });
});
