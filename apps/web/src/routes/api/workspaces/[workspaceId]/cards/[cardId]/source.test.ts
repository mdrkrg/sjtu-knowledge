import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  CardNotFoundError: class CardNotFoundError extends Error {
    constructor() {
      super("Card not found");
      this.name = "CardNotFoundError";
    }
  },
  CardSourceUnavailableError: class CardSourceUnavailableError extends Error {
    constructor() {
      super("Card source unavailable");
      this.name = "CardSourceUnavailableError";
    }
  },
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  getWorkspaceService: vi.fn(),
  source: vi.fn(),
}));

vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/cards/service", () => ({
  CardNotFoundError: fixture.CardNotFoundError,
  CardSourceUnavailableError: fixture.CardSourceUnavailableError,
  CardService: class {
    source = fixture.source;
  },
}));

import { GET } from "./source";

const cardId = "00000000-0000-4000-8000-000000000003";
const request = new Request(`http://localhost/api/workspaces/10001/cards/${cardId}/source`);

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({});
});

describe("workspace card source route", () => {
  // Spec FR-3 and AC-3: source loading returns a session window containing the target message.
  it("loads an authorized source through the card and workspace scope", async () => {
    const source = {
      session: {
        id: "00000000-0000-4000-8000-000000000001",
        workspace_id: "10001",
        messages: {
          items: [{ id: "00000000-0000-4000-8000-000000000002", sequence: 30 }],
          next_cursor: "29",
        },
      },
      target_message_id: "00000000-0000-4000-8000-000000000002",
    };
    fixture.source.mockReturnValue(source);

    const response = await GET({
      params: { workspaceId: "10001", cardId },
      request,
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, data: source });
    expect(source.session.messages.items.map((message) => message.id)).toContain(
      source.target_message_id,
    );
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
    expect(fixture.source).toHaveBeenCalledWith(10001, cardId, fixture.principal.userId);
  });

  // Spec 2.2 and FR-3: unavailable sources use one response without existence disclosure.
  it.each([
    "missing anchor",
    "deleted message",
    "foreign owner",
  ])("normalizes %s as CARD_SOURCE_UNAVAILABLE", async () => {
    fixture.source.mockImplementation(() => {
      throw new fixture.CardSourceUnavailableError();
    });

    const response = await GET({
      params: { workspaceId: "10001", cardId },
      request,
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: {
        code: "CARD_SOURCE_UNAVAILABLE",
        message: "Card source unavailable",
        retryable: false,
      },
    });
  });

  // Spec 4.2: a card outside the path workspace is not resolved as a source.
  it("returns CARD_NOT_FOUND for a foreign workspace card", async () => {
    fixture.source.mockImplementation(() => {
      throw new fixture.CardNotFoundError();
    });

    const response = await GET({
      params: { workspaceId: "10001", cardId },
      request,
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "CARD_NOT_FOUND" },
    });
  });
});
