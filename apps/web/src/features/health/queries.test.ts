import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchHealth, healthQueryOptions } from "./queries";

describe("health query", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches local health data through ky", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ status: "ok", service: "test-service" }), {
          headers: { "Content-Type": "application/json" },
        }),
    );

    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchHealth()).resolves.toEqual({ status: "ok", service: "test-service" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const request = fetchMock.mock.calls[0]?.[0];
    expect(request).toBeInstanceOf(Request);
    if (!(request instanceof Request)) {
      throw new Error("Ky must call fetch with a Request");
    }
    expect(request.url).toContain("/api/health.json");
  });

  it("uses a stable Solid Query key", () => {
    expect(healthQueryOptions().queryKey).toEqual(["health"]);
  });
});
