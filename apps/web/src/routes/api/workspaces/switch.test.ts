import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  getWorkspaceService: vi.fn(),
}));
vi.mock("@/server/weknora/client", () => fixture);

import { POST } from "./switch";

function request(workspace_id: unknown): Request {
  return new Request("http://localhost/api/workspaces/switch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspace_id }),
  });
}

const member = {
  tenant: {
    id: 10001,
    name: "Alpha",
    description: "",
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  memberships: [{ tenant_id: 10001, role: "owner" }],
};

afterEach(() => vi.clearAllMocks());

describe("POST /api/workspaces/switch", () => {
  it("returns metadata for an authorized numeric workspace", async () => {
    fixture.getWorkspaceService.mockResolvedValue({ authMe: async () => member });
    const response = await POST({ request: request(10001) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ id: "10001", role: "owner" });
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(10001);
  });

  it.each([
    "1",
    0,
    Number.MAX_SAFE_INTEGER + 1,
  ])("rejects invalid workspace ID %j before service acquisition", async (workspace_id) => {
    expect((await POST({ request: request(workspace_id) })).status).toBe(400);
    expect(fixture.getWorkspaceService).not.toHaveBeenCalled();
  });

  it("returns not found for membership or scoped tenant mismatch", async () => {
    fixture.getWorkspaceService.mockResolvedValue({
      authMe: async () => ({ ...member, memberships: [] }),
    });
    expect((await POST({ request: request(10001) })).status).toBe(404);
    fixture.getWorkspaceService.mockResolvedValue({
      authMe: async () => ({ ...member, tenant: { ...member.tenant, id: 10002 } }),
    });
    expect((await POST({ request: request(10001) })).status).toBe(404);
  });
});
