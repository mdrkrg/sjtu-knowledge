import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  enterLogContext: vi.fn(),
  runWithLogContext: vi.fn((_context: unknown, callback: () => unknown) => callback()),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@solidjs/start/middleware", () => ({ createMiddleware: (hooks: unknown) => hooks }));
vi.mock("@/server/logging", () => ({
  enterLogContext: fixture.enterLogContext,
  runWithLogContext: fixture.runWithLogContext,
  logger: { info: fixture.info, warn: fixture.warn, error: fixture.error },
}));

import middleware from "./index";

type Hooks = {
  onRequest: (event: Record<string, unknown>) => void;
  onBeforeResponse: (
    event: Record<string, unknown>,
    response: { body?: unknown },
  ) => Response | undefined;
};
const hooks = middleware as unknown as Hooks;

const event = (path: string) => ({
  request: new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "User-Agent": "test-agent" },
  }),
  response: { headers: new Headers(), status: 202 },
  locals: {},
  nativeEvent: {},
});

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("request logging middleware lifecycle", () => {
  it("ignores non-API requests", () => {
    const page = event("/");
    hooks.onRequest(page);
    hooks.onBeforeResponse(page, {});

    expect(page.response.headers.has("X-Request-ID")).toBe(false);
    expect(fixture.info).not.toHaveBeenCalled();
  });

  it("adds a stable request ID and records a completed API response", () => {
    const api = event("/api/sessions/session-1/messages");
    hooks.onRequest(api);
    const requestId = api.response.headers.get("X-Request-ID");
    const response = hooks.onBeforeResponse(api, { body: new Response(null, { status: 403 }) });

    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(api.response.headers.get("X-Request-ID")).toBe(requestId);
    expect(response?.headers.get("X-Request-ID")).toBe(requestId);
    expect(fixture.enterLogContext).toHaveBeenCalledWith({ request_id: requestId });
    expect(fixture.warn).toHaveBeenCalledWith(
      "request.completed",
      expect.objectContaining({
        method: "POST",
        route: "/api/sessions/:sessionId/messages",
        status: 403,
        user_agent: "test-agent",
      }),
    );
  });

  it("falls back to native response status when request setup did not run", () => {
    const api = event("/api/workspaces");
    api.nativeEvent = { node: { res: { statusCode: 500 } } };
    hooks.onBeforeResponse(api, {});

    expect(api.response.headers.get("X-Request-ID")).toMatch(/^[0-9a-f-]{36}$/);
    expect(fixture.error).toHaveBeenCalledWith(
      "request.completed",
      expect.objectContaining({ status: 500, route: "/api/workspaces" }),
    );
  });

  it("strips the application base before matching and normalizing API logs", () => {
    vi.stubEnv("BASE_URL", "/web/");
    const api = event("/web/api/workspaces");

    hooks.onRequest(api);
    hooks.onBeforeResponse(api, { body: new Response(null, { status: 200 }) });

    expect(api.response.headers.get("X-Request-ID")).toMatch(/^[0-9a-f-]{36}$/);
    expect(fixture.info).toHaveBeenCalledWith(
      "request.completed",
      expect.objectContaining({ route: "/api/workspaces" }),
    );
  });

  it("adds the request ID to a response with immutable headers", () => {
    const api = event("/api/documents/document-1/download");
    hooks.onRequest(api);
    const redirected = Response.redirect("https://example.test/document", 303);

    const response = hooks.onBeforeResponse(api, { body: redirected });

    expect(redirected.headers.has("X-Request-ID")).toBe(false);
    expect(response?.headers.get("X-Request-ID")).toMatch(/^[0-9a-f-]{36}$/);
    expect(response?.status).toBe(303);
    expect(response?.headers.get("Location")).toBe("https://example.test/document");
  });
});
