import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  CardSourceUnavailableError: class CardSourceUnavailableError extends Error {
    constructor() {
      super("Card source unavailable");
      this.name = "CardSourceUnavailableError";
    }
  },
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  requireCsrf: vi.fn(),
  getWorkspaceService: vi.fn(),
  requireMessageSource: vi.fn(),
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
vi.mock("@/server/sessions/service", () => ({
  SessionService: class {
    requireMessageSource = fixture.requireMessageSource;
  },
}));
vi.mock("@/server/cards/service", () => ({
  CardSourceUnavailableError: fixture.CardSourceUnavailableError,
  CardService: class {
    list = fixture.list;
    create = fixture.create;
    reorder = fixture.reorder;
  },
}));

import { GET, POST } from "./[workspaceId]/cards/index";
import { PUT } from "./[workspaceId]/cards/order";

const sourceSessionId = "00000000-0000-4000-8000-000000000001";
const sourceMessageId = "00000000-0000-4000-8000-000000000002";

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
  fixture.requireMessageSource.mockReturnValue(undefined);
});

describe("workspace card routes", () => {
  // Personal Cards require active membership but not Workspace write access.
  it("authorizes personal Card creation and collection access", async () => {
    fixture.requirePrincipal.mockResolvedValue(fixture.principal);
    fixture.list.mockReturnValue([]);
    fixture.create.mockReturnValue({ id: "card" });
    fixture.reorder.mockReturnValue([]);

    expect((await GET({ params: { workspaceId: "10001" }, request: request() })).status).toBe(200);
    expect(
      (
        await POST({
          params: { workspaceId: "10001" },
          request: request("POST", {
            content: "Card",
            source_session_id: sourceSessionId,
            source_message_id: sourceMessageId,
          }),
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
    expect(fixture.requireMessageSource).toHaveBeenCalledWith({
      sessionId: sourceSessionId,
      messageId: sourceMessageId,
      userId: fixture.principal.userId,
      workspaceId: 10001,
    });
    expect(fixture.list).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.create).toHaveBeenCalledWith(
      10001,
      fixture.principal.userId,
      "Card",
      sourceSessionId,
      sourceMessageId,
    );
    expect(fixture.create).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.reorder).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.list).toHaveBeenCalledWith(10001, fixture.principal.userId);
    expect(fixture.reorder).toHaveBeenCalledWith(10001, fixture.principal.userId, []);
  });

  it("checks unsafe request origins and does not access cards when membership fails", async () => {
    fixture.requirePrincipal.mockResolvedValue(fixture.principal);
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));

    expect((await GET({ params: { workspaceId: "10001" }, request: request() })).status).toBe(404);
    expect(
      (
        await POST({
          params: { workspaceId: "10001" },
          request: request("POST", {
            content: "Card",
            source_session_id: sourceSessionId,
            source_message_id: sourceMessageId,
          }),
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

  // Spec FR-1 and AC-1: content length is measured in Unicode code points.
  it("accepts 5000 astral code points and rejects 5001", async () => {
    fixture.create.mockReturnValue({ id: "card" });
    const body = (content: string) => ({
      content,
      source_session_id: sourceSessionId,
      source_message_id: sourceMessageId,
    });

    expect(
      (
        await POST({
          params: { workspaceId: "10001" },
          request: request("POST", body("\u{1F600}".repeat(5000))),
        })
      ).status,
    ).toBe(201);
    expect(fixture.create).toHaveBeenCalledTimes(1);
    expect(
      (
        await POST({
          params: { workspaceId: "10001" },
          request: request("POST", body("\u{1F600}".repeat(5001))),
        })
      ).status,
    ).toBe(400);
    expect(fixture.create).toHaveBeenCalledTimes(1);
  });

  // Spec FR-1 and AC-1: create rejects blank content and incomplete source anchors.
  it.each([
    {
      content: "   ",
      source_session_id: sourceSessionId,
      source_message_id: sourceMessageId,
    },
    { content: "Card", source_session_id: sourceSessionId },
    { content: "Card", source_message_id: sourceMessageId },
    { content: "Card" },
  ])("rejects an invalid anchored create payload", async (body) => {
    const response = await POST({
      params: { workspaceId: "10001" },
      request: request("POST", body),
    });

    expect(response.status).toBe(400);
    expect(fixture.requireMessageSource).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
  });

  // Every active member, including viewers, can mutate personal Cards.
  it("does not require Workspace write access for personal Card writes", async () => {
    fixture.create.mockReturnValue({ id: "card" });
    fixture.reorder.mockReturnValue([]);

    const createResponse = await POST({
      params: { workspaceId: "10001" },
      request: request("POST", {
        content: "Card",
        source_session_id: sourceSessionId,
        source_message_id: sourceMessageId,
      }),
    });
    const reorderResponse = await PUT({
      params: { workspaceId: "10001" },
      request: request("PUT", { card_ids: [] }),
    });

    expect(createResponse.status).toBe(201);
    expect(reorderResponse.status).toBe(200);
  });

  // Spec FR-1 and AC-1: invalid or cross-workspace message anchors are rejected generically.
  it("does not create a card when the source message is unavailable", async () => {
    fixture.requireMessageSource.mockImplementation(() => {
      throw new fixture.CardSourceUnavailableError();
    });

    const response = await POST({
      params: { workspaceId: "10001" },
      request: request("POST", {
        content: "Card",
        source_session_id: sourceSessionId,
        source_message_id: sourceMessageId,
      }),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "CARD_SOURCE_UNAVAILABLE" },
    });
    expect(fixture.create).not.toHaveBeenCalled();
  });
});
