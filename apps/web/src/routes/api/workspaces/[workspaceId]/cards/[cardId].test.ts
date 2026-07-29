import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  CardNotFoundError: class CardNotFoundError extends Error {
    constructor() {
      super("Card not found");
      this.name = "CardNotFoundError";
    }
  },
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  requireCsrf: vi.fn(),
  getWorkspaceService: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: fixture.requireCsrf }));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/cards/service", () => ({
  CardNotFoundError: fixture.CardNotFoundError,
  CardService: class {
    update = fixture.update;
    delete = fixture.delete;
  },
}));

import { DELETE, PATCH } from "./[cardId]";

const cardId = "00000000-0000-4000-8000-000000000003";
const request = (method: "PATCH" | "DELETE", body?: object): Request =>
  new Request(`http://localhost/api/workspaces/10001/cards/${cardId}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: "http://localhost" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({});
});

describe("workspace card item route", () => {
  // Personal Card mutation requires membership and CSRF, not Workspace write access.
  it("updates only the authenticated user's Card content", async () => {
    fixture.update.mockReturnValue({ id: cardId, content: "Updated" });

    const response = await PATCH({
      params: { workspaceId: "10001", cardId },
      request: request("PATCH", { content: "Updated" }),
    });

    expect(response.status).toBe(200);
    expect(fixture.requireCsrf).toHaveBeenCalledOnce();
    expect(fixture.update).toHaveBeenCalledWith(10001, "user-1", cardId, "Updated");
  });

  // Spec FR-2 and 2.3: PATCH accepts content and no anchor or metadata fields.
  it.each([
    "source_session_id",
    "source_message_id",
    "position",
  ])("rejects the extra PATCH field %s", async (field) => {
    const response = await PATCH({
      params: { workspaceId: "10001", cardId },
      request: request("PATCH", {
        content: "Updated",
        [field]: "00000000-0000-4000-8000-000000000004",
      }),
    });

    expect(response.status).toBe(400);
    expect(fixture.update).not.toHaveBeenCalled();
  });

  // Spec FR-2 and AC-2: PATCH rejects blank and overlong Unicode content.
  it.each([
    "   ",
    `${"a".repeat(5000)}\u{1F600}`,
  ])("rejects invalid update content", async (content) => {
    const response = await PATCH({
      params: { workspaceId: "10001", cardId },
      request: request("PATCH", { content }),
    });

    expect(response.status).toBe(400);
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("allows viewer-equivalent members to mutate their personal Cards", async () => {
    fixture.update.mockReturnValue({ id: cardId, content: "Updated" });

    const updateResponse = await PATCH({
      params: { workspaceId: "10001", cardId },
      request: request("PATCH", { content: "Updated" }),
    });
    const deleteResponse = await DELETE({
      params: { workspaceId: "10001", cardId },
      request: request("DELETE"),
    });

    expect(updateResponse.status).toBe(200);
    expect(deleteResponse.status).toBe(204);
  });

  // Spec 4.2: item mutations scope the card ID to the path workspace ID.
  it.each([
    ["PATCH", fixture.update],
    ["DELETE", fixture.delete],
  ] as const)("returns CARD_NOT_FOUND for a foreign workspace card on %s", async (method, call) => {
    call.mockImplementation(() => {
      throw new fixture.CardNotFoundError();
    });

    const response =
      method === "PATCH"
        ? await PATCH({
            params: { workspaceId: "10001", cardId },
            request: request("PATCH", { content: "Updated" }),
          })
        : await DELETE({
            params: { workspaceId: "10001", cardId },
            request: request("DELETE"),
          });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "CARD_NOT_FOUND" },
    });
    expect(call).toHaveBeenCalledWith(
      10001,
      fixture.principal.userId,
      cardId,
      ...(method === "PATCH" ? ["Updated"] : []),
    );
  });

  // DELETE is CSRF protected and jointly scoped to Workspace, user, and Card.
  it("deletes the authenticated user's Card and returns no content", async () => {
    fixture.delete.mockReturnValue(undefined);

    const response = await DELETE({
      params: { workspaceId: "10001", cardId },
      request: request("DELETE"),
    });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(fixture.requireCsrf).toHaveBeenCalledOnce();
    expect(fixture.delete).toHaveBeenCalledWith(10001, fixture.principal.userId, cardId);
  });
});
