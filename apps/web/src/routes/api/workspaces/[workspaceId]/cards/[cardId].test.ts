import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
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

  // Spec FR-2 and 2.3: PATCH rejects every source anchor field.
  it("rejects attempts to mutate immutable source anchors", async () => {
    const response = await PATCH({
      params: { workspaceId: "10001", cardId },
      request: request("PATCH", {
        content: "Updated",
        source_session_id: "00000000-0000-4000-8000-000000000004",
      }),
    });

    expect(response.status).toBe(400);
    expect(fixture.update).not.toHaveBeenCalled();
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
