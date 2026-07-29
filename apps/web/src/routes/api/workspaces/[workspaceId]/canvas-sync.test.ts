import type { DataSource } from "@sjtu-knowledge/weknora-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  requireCsrf: vi.fn(),
  getWorkspaceService: vi.fn(),
  requireWriteAccess: vi.fn(),
  listKnowledgeBases: vi.fn(),
  listDataSources: vi.fn(),
  triggerSync: vi.fn(),
}));

vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: fixture.requireCsrf }));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));

import { POST } from "./canvas-sync";

const request = (): Request =>
  new Request("http://localhost/api/workspaces/10001/canvas-sync", {
    method: "POST",
    headers: { Origin: "http://localhost" },
  });

const source = (overrides: Partial<DataSource>): DataSource => ({
  id: "source-1",
  tenant_id: 10001,
  knowledge_base_id: "kb-1",
  name: "Canvas",
  type: "canvas",
  sync_schedule: "",
  sync_mode: "incremental",
  status: "active",
  conflict_strategy: "overwrite",
  sync_deletions: false,
  last_sync_at: null,
  sync_log_retention_days: 7,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  total_items_synced: 0,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.requireWriteAccess.mockResolvedValue(undefined);
  fixture.listKnowledgeBases.mockResolvedValue([
    { id: "kb-1", tenant_id: 10001 },
    { id: "kb-2", tenant_id: 10001 },
  ]);
  fixture.listDataSources.mockImplementation(async (knowledgeBaseId: string) => {
    if (knowledgeBaseId === "kb-2") throw new Error("upstream unavailable");
    return [
      source({ id: "start" }),
      source({ id: "running", latest_sync_log: { status: "running" } as never }),
      source({ id: "paused", status: "paused" }),
      source({ id: "other", type: "notion" }),
      source({ id: "failed" }),
    ];
  });
  fixture.triggerSync.mockImplementation(async (id: string) => {
    if (id === "failed") throw new Error("trigger rejected");
    return { id: `log-${id}`, status: "running" };
  });
  fixture.getWorkspaceService.mockResolvedValue({
    workspaceId: 10001,
    requireWriteAccess: fixture.requireWriteAccess,
    listKnowledgeBases: fixture.listKnowledgeBases,
    client: {
      dataSources: {
        list: fixture.listDataSources,
        triggerSync: fixture.triggerSync,
      },
    },
  });
});

describe("Canvas DataSource synchronization route", () => {
  it("starts eligible Canvas sources and summarizes skipped and failed work", async () => {
    const response = await POST({ params: { workspaceId: "10001" }, request: request() });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: {
        started: 1,
        alreadyRunning: 1,
        inactive: 1,
        triggerFailed: 1,
        scanFailed: 1,
      },
    });
    expect(fixture.requireCsrf).toHaveBeenCalledWith(expect.any(Request));
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
    expect(fixture.requireWriteAccess).toHaveBeenCalledOnce();
    expect(fixture.listDataSources).toHaveBeenCalledTimes(2);
    expect(fixture.triggerSync.mock.calls.map(([id]) => id).sort()).toEqual(["failed", "start"]);
  });

  it("rejects unauthorized requests before scanning DataSources", async () => {
    fixture.requireWriteAccess.mockRejectedValue(new Error("Workspace write access required"));

    const response = await POST({ params: { workspaceId: "10001" }, request: request() });

    expect(response.status).toBe(500);
    expect(fixture.listKnowledgeBases).not.toHaveBeenCalled();
    expect(fixture.listDataSources).not.toHaveBeenCalled();
  });

  it("rejects inconsistent source ownership instead of triggering it", async () => {
    fixture.listKnowledgeBases.mockResolvedValue([{ id: "kb-1", tenant_id: 10001 }]);
    fixture.listDataSources.mockResolvedValue([
      source({ id: "foreign-tenant", tenant_id: 20002 }),
      source({ id: "foreign-base", knowledge_base_id: "kb-2" }),
      source({ id: "duplicate" }),
      source({ id: "duplicate" }),
    ]);

    const response = await POST({ params: { workspaceId: "10001" }, request: request() });

    await expect(response.json()).resolves.toEqual({
      success: true,
      data: {
        started: 0,
        alreadyRunning: 0,
        inactive: 0,
        triggerFailed: 0,
        scanFailed: 1,
      },
    });
    expect(fixture.triggerSync).not.toHaveBeenCalled();
  });
});
