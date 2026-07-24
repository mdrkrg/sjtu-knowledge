import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  requireCsrf: vi.fn(),
  getWorkspaceService: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  reorder: vi.fn(),
}));
vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: fixture.requireCsrf }));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/cards/service", () => ({
  CardService: class {
    list = fixture.list;
    create = fixture.create;
    reorder = fixture.reorder;
  },
}));

import { GET, POST } from "./[workspaceId]/cards/index";
import { PUT } from "./[workspaceId]/cards/order";

const request = (method = "GET", body?: object): Request =>
  new Request("http://localhost/api/workspaces/10001/cards", {
    method,
    headers: { "Content-Type": "application/json", Origin: "http://localhost" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({});
});

describe("workspace card routes", () => {
  it("uses the app principal and authorizes membership before card access", async () => {
    fixture.requirePrincipal.mockResolvedValue(fixture.principal);
    fixture.list.mockReturnValue([]);
    fixture.create.mockReturnValue({ id: "card" });
    fixture.reorder.mockReturnValue([]);

    expect((await GET({ params: { workspaceId: "10001" }, request: request() })).status).toBe(200);
    expect(
      (
        await POST({
          params: { workspaceId: "10001" },
          request: request("POST", { content: "Card" }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await PUT({
          params: { workspaceId: "10001" },
          request: request("PUT", { card_ids: [] }),
        })
      ).status,
    ).toBe(200);
    await expect(
      (await GET({ params: { workspaceId: "10001" }, request: request() })).json(),
    ).resolves.toEqual({ success: true, data: [] });

    expect(fixture.requirePrincipal).toHaveBeenCalledTimes(4);
    expect(fixture.getWorkspaceService).toHaveBeenCalledTimes(4);
    expect(fixture.getWorkspaceService).toHaveBeenNthCalledWith(1, fixture.principal, 10001);
    expect(fixture.getWorkspaceService).toHaveBeenNthCalledWith(2, fixture.principal, 10001);
    expect(fixture.getWorkspaceService).toHaveBeenNthCalledWith(3, fixture.principal, 10001);
    expect(fixture.getWorkspaceService).toHaveBeenNthCalledWith(4, fixture.principal, 10001);
    expect(fixture.list).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.create).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.reorder).toHaveBeenCalledAfter(fixture.getWorkspaceService);
  });

  it("checks unsafe request origins and does not access cards when membership fails", async () => {
    fixture.requirePrincipal.mockResolvedValue(fixture.principal);
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));

    expect((await GET({ params: { workspaceId: "10001" }, request: request() })).status).toBe(404);
    expect(
      (
        await POST({
          params: { workspaceId: "10001" },
          request: request("POST", { content: "Card" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await PUT({
          params: { workspaceId: "10001" },
          request: request("PUT", { card_ids: [] }),
        })
      ).status,
    ).toBe(404);
    await expect(
      (await GET({ params: { workspaceId: "10001" }, request: request() })).json(),
    ).resolves.toMatchObject({
      success: false,
      error: { code: "WORKSPACE_NOT_FOUND" },
    });

    expect(fixture.requireCsrf).toHaveBeenCalledTimes(2);
    expect(fixture.requireCsrf.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.requirePrincipal.mock.invocationCallOrder[1] ?? 0,
    );
    expect(fixture.requireCsrf.mock.invocationCallOrder[1]).toBeLessThan(
      fixture.requirePrincipal.mock.invocationCallOrder[2] ?? 0,
    );
    expect(fixture.list).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.reorder).not.toHaveBeenCalled();
  });
});
