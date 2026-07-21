import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  authorize: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  reorder: vi.fn(),
}));
vi.mock("@/server/workspaces/persistence", () => ({ ensureLocalWorkspace: fixture.authorize }));
vi.mock("@/server/cards/service", () => ({
  CardService: class {
    list = fixture.list;
    create = fixture.create;
    reorder = fixture.reorder;
  },
}));

import { GET, POST } from "./[workspaceId]/cards/index";
import { PUT } from "./[workspaceId]/cards/order";

afterEach(() => vi.clearAllMocks());

describe("workspace card routes", () => {
  it("authorizes before listing, creating, and reordering cards", async () => {
    fixture.list.mockReturnValue([]);
    fixture.create.mockReturnValue({ id: "card" });
    fixture.reorder.mockReturnValue([]);
    expect((await GET({ params: { workspaceId: "10001" } })).status).toBe(200);
    expect(
      (
        await POST({
          params: { workspaceId: "10001" },
          request: new Request("http://localhost", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: "Card" }),
          }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await PUT({
          params: { workspaceId: "10001" },
          request: new Request("http://localhost", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ card_ids: [] }),
          }),
        })
      ).status,
    ).toBe(200);
    expect(fixture.authorize).toHaveBeenCalledTimes(3);
    expect(fixture.list).toHaveBeenCalledAfter(fixture.authorize);
    expect(fixture.create).toHaveBeenCalledAfter(fixture.authorize);
    expect(fixture.reorder).toHaveBeenCalledAfter(fixture.authorize);
  });

  it("does not access cards when authorization fails", async () => {
    fixture.authorize.mockRejectedValue(new Error("Workspace not found: 10001"));
    expect((await GET({ params: { workspaceId: "10001" } })).status).toBe(404);
    expect(fixture.list).not.toHaveBeenCalled();
  });
});
