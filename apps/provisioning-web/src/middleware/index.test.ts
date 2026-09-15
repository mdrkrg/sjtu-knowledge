import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@solidjs/start/middleware", () => ({
  createMiddleware: (options: { onBeforeResponse: (event: unknown) => void }) => options,
}));

import { applyFrameAncestors, default as middleware } from "./index";

describe("frame-ancestors CSP middleware", () => {
  const LTI_ENV = {
    CANVAS_LTI_ISS: "https://canvas.example.edu",
    CANVAS_LTI_CLIENT_ID: "lti-client",
    CANVAS_LTI_STATE_SECRET: Buffer.alloc(32, 7).toString("base64"),
    CANVAS_LTI_PRIVATE_KEY: "bG9jYWwtdGVzdC1rZXk=",
  };

  afterEach(() => {
    for (const key of [...Object.keys(LTI_ENV), "CANVAS_LTI_FRAME_ANCESTORS"] as const) {
      delete process.env[key];
    }
  });

  function configure(overrides: Record<string, string | undefined> = {}): void {
    for (const [key, value] of Object.entries(LTI_ENV)) {
      process.env[key] = value;
    }
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  it("restricts framing to the configured Canvas platform origin", () => {
    configure();
    const headers = new Headers();
    applyFrameAncestors(headers);
    expect(headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors https://canvas.example.edu",
    );
  });

  it("honors the CANVAS_LTI_FRAME_ANCESTORS override verbatim", () => {
    configure({ CANVAS_LTI_FRAME_ANCESTORS: "'self' https://canvas.example.edu" });
    const headers = new Headers();
    applyFrameAncestors(headers);
    expect(headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors 'self' https://canvas.example.edu",
    );
  });

  it("leaves responses untouched when the LTI path is disabled", () => {
    const headers = new Headers();
    applyFrameAncestors(headers);
    expect(headers.has("Content-Security-Policy")).toBe(false);
  });

  it("fails open without a header when the platform origin is malformed", () => {
    configure({ CANVAS_LTI_ISS: "not-an-origin" });
    const headers = new Headers();
    expect(() => applyFrameAncestors(headers)).not.toThrow();
    expect(headers.has("Content-Security-Policy")).toBe(false);
  });

  it("applies the header to every response through the middleware event", () => {
    configure();
    const headers = new Headers();
    const options = middleware as unknown as {
      onBeforeResponse: (event: { response: { headers: Headers } }) => void;
    };
    options.onBeforeResponse({ response: { headers } });
    expect(headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors https://canvas.example.edu",
    );
  });
});
