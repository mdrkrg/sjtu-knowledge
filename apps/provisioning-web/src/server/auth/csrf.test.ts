import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { portalCsrfRejection } from "./csrf";

const ORIGIN = "https://portal.test";

beforeEach(() => {
  process.env.APP_PUBLIC_ORIGIN = ORIGIN;
});

afterEach(() => {
  delete process.env.APP_PUBLIC_ORIGIN;
});

describe("portalCsrfRejection", () => {
  it("allows safe methods without an Origin header", () => {
    expect(portalCsrfRejection(new Request(`${ORIGIN}/api/courses`, { method: "GET" }))).toBeNull();
    expect(
      portalCsrfRejection(new Request(`${ORIGIN}/api/courses`, { method: "HEAD" })),
    ).toBeNull();
  });

  it("allows a non-GET whose Origin matches the configured public origin", () => {
    expect(
      portalCsrfRejection(
        new Request(`${ORIGIN}/api/authorize/confirm`, {
          method: "POST",
          headers: { origin: ORIGIN },
        }),
      ),
    ).toBeNull();
  });

  it("rejects a cross-site Origin", async () => {
    const response = portalCsrfRejection(
      new Request(`${ORIGIN}/api/authorize/confirm`, {
        method: "POST",
        headers: { origin: "https://evil.test" },
      }),
    );
    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({ error: "ORIGIN_REJECTED" });
  });

  it("rejects a missing Origin header on state-changing methods", () => {
    expect(
      portalCsrfRejection(new Request(`${ORIGIN}/api/authorize/confirm`, { method: "POST" })),
    ).not.toBeNull();
  });

  it("rejects when the Origin matches the request URL but not the configured origin", () => {
    // Behind a proxy the request URL can differ from the public origin; only
    // the configured origin is trusted.
    expect(
      portalCsrfRejection(
        new Request("http://internal:3001/api/authorize/confirm", {
          method: "POST",
          headers: { origin: "http://internal:3001" },
        }),
      ),
    ).not.toBeNull();
  });
});
