import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./session")>()),
  resolveAppSession: fixture.resolve,
}));

import { requirePrincipal } from "./principal";

afterEach(() => vi.clearAllMocks());

describe("page session binding", () => {
  it("hands the page binding to the session resolver", async () => {
    fixture.resolve.mockResolvedValue({ sessionId: "session-1" });
    const principal = await requirePrincipal(
      new Request("https://app.test/api/workspaces", {
        headers: { "X-App-Session-Id": "session-1" },
      }),
    );
    expect(principal.sessionId).toBe("session-1");
    expect(fixture.resolve).toHaveBeenCalledWith(expect.any(Request), {
      expectedSessionId: "session-1",
    });
  });

  it("expects no binding when the request carries none", async () => {
    fixture.resolve.mockResolvedValue({ sessionId: "session-1" });
    await requirePrincipal(new Request("https://app.test/api/workspaces"));
    expect(fixture.resolve).toHaveBeenCalledWith(expect.any(Request), {
      expectedSessionId: undefined,
    });
  });
});
