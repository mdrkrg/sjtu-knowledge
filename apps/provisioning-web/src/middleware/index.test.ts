import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@solidjs/start/middleware", () => ({
  createMiddleware: (options: unknown) => options,
}));

vi.mock("@/server/logger", async () => {
  const { mockPortalLogger } = await import("@/server/test-support/logger");
  return mockPortalLogger();
});

import { lastLog, testLogger } from "@/server/test-support/logger";
import { applyFrameAncestors, default as middleware } from "./index";

interface MiddlewareOptions {
  onRequest?: (event: {
    request: Request;
    response: { headers: Headers };
    locals: Record<string, unknown>;
  }) => void;
  onBeforeResponse?: (
    event: {
      request: Request;
      response: { headers: Headers; status?: number };
      locals: Record<string, unknown>;
    },
    response: { body?: unknown },
  ) => Response | undefined;
}

const options = middleware as unknown as MiddlewareOptions;

interface EventHandle {
  request: Request;
  response: { headers: Headers; status?: number };
  locals: Record<string, unknown>;
  nativeEvent: Record<string, unknown>;
}

function eventFor(path: string, method = "GET"): EventHandle {
  return {
    request: new Request(`https://portal.test${path}`, { method }),
    response: { headers: new Headers() },
    locals: {},
    nativeEvent: {},
  };
}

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

  function cspHeader(overrides: Record<string, string | undefined> = {}): Headers {
    configure(overrides);
    const headers = new Headers();
    applyFrameAncestors(headers);
    return headers;
  }

  it("restricts framing to the configured Canvas platform origin", () => {
    expect(cspHeader().get("Content-Security-Policy")).toBe(
      "frame-ancestors https://canvas.example.edu",
    );
  });

  it("honors the CANVAS_LTI_FRAME_ANCESTORS override verbatim", () => {
    expect(
      cspHeader({ CANVAS_LTI_FRAME_ANCESTORS: "'self' https://canvas.example.edu" }).get(
        "Content-Security-Policy",
      ),
    ).toBe("frame-ancestors 'self' https://canvas.example.edu");
  });

  it("leaves responses untouched when the LTI path is disabled", () => {
    const headers = cspHeader(
      Object.fromEntries(Object.keys(LTI_ENV).map((key) => [key, undefined])),
    );
    expect(headers.has("Content-Security-Policy")).toBe(false);
  });

  it("fails open without a header when the platform origin is malformed", () => {
    expect(cspHeader({ CANVAS_LTI_ISS: "not-an-origin" }).has("Content-Security-Policy")).toBe(
      false,
    );
  });

  it("applies the header to every response through the middleware event", () => {
    configure();
    const event = eventFor("/courses");
    const response = options.onBeforeResponse?.(event, {
      body: new Response(null, { status: 200 }),
    });
    expect(event.response.headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors https://canvas.example.edu",
    );
    expect(response?.headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors https://canvas.example.edu",
    );
  });

  it("applies the header to a response with immutable headers", () => {
    configure();
    const event = eventFor("/courses");
    const redirected = Response.redirect("https://canvas.example.edu/courses", 302);

    const response = options.onBeforeResponse?.(event, { body: redirected });

    expect(redirected.headers.has("Content-Security-Policy")).toBe(false);
    expect(response?.headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors https://canvas.example.edu",
    );
    expect(response?.headers.get("Location")).toBe("https://canvas.example.edu/courses");
  });
});

describe("request logging middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => vi.unstubAllEnvs());

  it("logs api requests at the level matching the status", () => {
    const event = eventFor("/api/courses/42/manage", "POST");
    options.onRequest?.(event);
    const response = options.onBeforeResponse?.(event, {
      body: new Response(null, { status: 200 }),
    });

    const logged = lastLog("info");
    expect(logged?.event).toBe("request.completed");
    expect(logged?.fields).toMatchObject({
      request_id: event.locals.requestId,
      method: "POST",
      route: "/api/courses/:courseId/:action",
      status: 200,
    });
    expect(event.response.headers.get("X-Request-ID")).toBe(event.locals.requestId);
    expect(response?.headers.get("X-Request-ID")).toBe(event.locals.requestId);

    const detail = eventFor("/api/admin/courses/5");
    options.onRequest?.(detail);
    options.onBeforeResponse?.(detail, { body: new Response(null, { status: 200 }) });
    expect(lastLog("info")?.fields).toMatchObject({ route: "/api/admin/courses/:courseId" });

    options.onBeforeResponse?.(event, { body: new Response(null, { status: 409 }) });
    expect(testLogger.warn).toHaveBeenCalledTimes(1);

    options.onBeforeResponse?.(event, { body: new Response(null, { status: 500 }) });
    expect(testLogger.error).toHaveBeenCalledTimes(1);
  });

  it("ignores non-api requests entirely", () => {
    const event = eventFor("/courses");
    options.onRequest?.(event);
    options.onBeforeResponse?.(event, { body: new Response(null, { status: 200 }) });

    expect(event.locals.requestId).toBeUndefined();
    expect(testLogger.info).not.toHaveBeenCalled();
    expect(testLogger.warn).not.toHaveBeenCalled();
    expect(testLogger.error).not.toHaveBeenCalled();
  });

  it("strips the application base before matching and normalizing API logs", () => {
    vi.stubEnv("BASE_URL", "/provisioning/");
    const event = eventFor("/provisioning/api/courses/42/manage", "POST");

    options.onRequest?.(event);
    options.onBeforeResponse?.(event, { body: new Response(null, { status: 200 }) });

    expect(event.response.headers.get("X-Request-ID")).toBe(event.locals.requestId);
    expect(lastLog("info")?.fields).toMatchObject({ route: "/api/courses/:courseId/:action" });
  });
});
