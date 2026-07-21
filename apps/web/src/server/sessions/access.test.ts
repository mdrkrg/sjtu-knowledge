import { describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  detail: {
    id: "00000000-0000-4000-8000-000000000001",
    workspace_id: "10001",
    title: "Session",
    workflow_id: "blank" as const,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    message_count: 0,
    messages: [],
  },
  get: vi.fn(),
  workspace: vi.fn(),
}));

vi.mock("./service", () => ({
  SessionService: class {
    get = fixture.get;
  },
}));
vi.mock("../weknora/client", () => ({ getWorkspaceService: fixture.workspace }));

import { authorizeSession } from "./access";

describe("authorizeSession", () => {
  it("authorizes the session's external numeric workspace before returning it", async () => {
    fixture.get.mockReturnValue(fixture.detail);
    fixture.workspace.mockResolvedValue({});

    await expect(authorizeSession(fixture.detail.id)).resolves.toBe(fixture.detail);
    expect(fixture.workspace).toHaveBeenCalledWith(10001);
  });

  it("rejects local session data after workspace membership is lost", async () => {
    fixture.get.mockReturnValue(fixture.detail);
    fixture.workspace.mockRejectedValue(new Error("Workspace not found: 10001"));

    await expect(authorizeSession(fixture.detail.id)).rejects.toThrow("Workspace not found: 10001");
  });
});
