import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "app-session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  getWorkspaceService: vi.fn(),
  bootstrap: vi.fn(),
  loggerInfo: vi.fn(),
}));

vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/sessions/service", () => ({
  SessionService: class {
    bootstrap = fixture.bootstrap;
  },
}));
vi.mock("@/server/logging", () => ({
  logger: { info: fixture.loggerInfo },
  runWithLogContext: (_context: unknown, callback: () => unknown) => callback(),
}));

import { AuthSessionError } from "@/server/auth/session";
import { PUT } from "./bootstrap";

const request = (body: unknown, origin = "http://localhost") =>
  new Request("http://localhost/api/sessions/bootstrap", {
    method: "PUT",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_PUBLIC_ORIGIN = "http://localhost";
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({});
});

describe("session bootstrap route", () => {
  it("returns the idempotent bootstrap result after membership authorization", async () => {
    const result = {
      session: { id: "00000000-0000-4000-8000-000000000001", workspace_id: "42" },
      created: true,
    };
    fixture.bootstrap.mockReturnValue(result);

    const response = await PUT({ request: request({ workspace_id: "42" }) });

    expect(response.status).toBe(200);
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 42);
    expect(fixture.bootstrap).toHaveBeenCalledWith(42, "user-1");
    expect(fixture.bootstrap).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.loggerInfo).toHaveBeenCalledWith("session.bootstrapped", {
      session_id: result.session.id,
      created: true,
    });
    await expect(response.json()).resolves.toEqual({ success: true, data: result });
  });

  it("rejects an invalid workspace before authorizing membership", async () => {
    const response = await PUT({ request: request({ workspace_id: "invalid" }) });

    expect(response.status).toBe(400);
    expect(fixture.getWorkspaceService).not.toHaveBeenCalled();
    expect(fixture.bootstrap).not.toHaveBeenCalled();
  });

  it("requires CSRF and authentication before bootstrapping", async () => {
    const csrf = await PUT({ request: request({ workspace_id: "42" }, "https://evil.test") });
    expect(csrf.status).toBe(403);

    fixture.requirePrincipal.mockRejectedValue(new AuthSessionError("AUTH_REQUIRED"));
    const auth = await PUT({ request: request({ workspace_id: "42" }) });
    expect(auth.status).toBe(401);
    expect(fixture.bootstrap).not.toHaveBeenCalled();
  });
});
