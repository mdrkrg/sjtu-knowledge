import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceAuthorizationError } from "@/server/weknora/errors";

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
  requireWriteAccess: vi.fn(),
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
  fixture.getWorkspaceService.mockResolvedValue({ requireWriteAccess: fixture.requireWriteAccess });
  fixture.requireWriteAccess.mockResolvedValue(undefined);
});

describe("workspace card item route", () => {
  // Spec FR-2 and AC-2: PATCH changes content while keeping the card scoped to its workspace.
  it("updates only card content after CSRF and write authorization", async () => {
    fixture.update.mockReturnValue({ id: cardId, content: "Updated" });

    const response = await PATCH({
      params: { workspaceId: "10001", cardId },
      request: request("PATCH", { content: "Updated" }),
    });

    expect(response.status).toBe(200);
    expect(fixture.requireCsrf).toHaveBeenCalledOnce();
    expect(fixture.requireWriteAccess).toHaveBeenCalledOnce();
    expect(fixture.update).toHaveBeenCalledWith(10001, cardId, "Updated");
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

  // Spec 2.2 and AC-1: update and delete stop when current write access is denied.
  it("rejects item mutations without workspace write access", async () => {
    fixture.requireWriteAccess.mockRejectedValue(new WorkspaceAuthorizationError());

    const updateResponse = await PATCH({
      params: { workspaceId: "10001", cardId },
      request: request("PATCH", { content: "Updated" }),
    });
    const deleteResponse = await DELETE({
      params: { workspaceId: "10001", cardId },
      request: request("DELETE"),
    });

    expect(updateResponse.status).toBe(403);
    expect(deleteResponse.status).toBe(403);
    expect(fixture.update).not.toHaveBeenCalled();
    expect(fixture.delete).not.toHaveBeenCalled();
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
    expect(call).toHaveBeenCalledWith(10001, cardId, ...(method === "PATCH" ? ["Updated"] : []));
  });

  // Spec 2.2 and 4.2: DELETE is CSRF protected, write authorized, and jointly scoped.
  it("deletes the workspace card and returns no content", async () => {
    fixture.delete.mockReturnValue(undefined);

    const response = await DELETE({
      params: { workspaceId: "10001", cardId },
      request: request("DELETE"),
    });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(fixture.requireCsrf).toHaveBeenCalledOnce();
    expect(fixture.requireWriteAccess).toHaveBeenCalledOnce();
    expect(fixture.delete).toHaveBeenCalledWith(10001, cardId);
  });
});
