import { describe, expect, it } from "vitest";
import { createWorkspaceController, type WorkspaceApiClient } from "./createWorkspaceController";

const record = (id: string, role = "owner") => ({
  id,
  name: `Workspace ${id}`,
  description: "",
  status: "active",
  role,
  business: "",
  storageQuota: 1024,
  storageUsed: 1,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
});
const catalog = (id: string) => ({
  knowledgeBases: [{ id: `kb-${id}`, name: id }],
  files: [
    {
      id: `doc-${id}`,
      name: id,
      fileType: "Markdown",
      sizeBytes: 1,
      knowledgeBaseId: `kb-${id}`,
      parseStatus: "completed" as const,
      enableStatus: "enabled" as const,
      filePath: id,
    },
  ],
});
function client(overrides: Partial<WorkspaceApiClient> = {}): WorkspaceApiClient {
  return {
    fetchWorkspaceBootstrap: async () => ({
      user: {
        id: "u",
        username: "alice",
        email: "a@example.com",
        avatar: "",
        canAccessAllWorkspaces: false,
        isSystemAdmin: false,
      },
      activeWorkspaceId: "A",
      workspaces: [record("A"), record("B")],
      tenantRequired: false,
      canCreateWorkspace: false,
    }),
    switchWorkspace: async (id) => record(id),
    listDocuments: async (id) => catalog(id),
    fetchDocument: async (_workspace, id) => ({ id, name: id, sections: [] }),
    listSessions: async () => [],
    createSession: async () => {
      throw new Error("unused");
    },
    forkSession: async () => {
      throw new Error("unused");
    },
    fetchSession: async () => {
      throw new Error("unused");
    },
    renameSession: async () => {
      throw new Error("unused");
    },
    deleteSession: async () => undefined,
    listCards: async () => [],
    createCard: async () => {
      throw new Error("unused");
    },
    reorderCards: async () => [],
    streamChat: async () => undefined,
    ...overrides,
  };
}
describe("workspace controller", () => {
  it("loads catalog only for the active SDK workspace and clears selection on switch", async () => {
    const controller = createWorkspaceController(undefined, client());
    await controller.initializeSessions();
    expect(controller.activeWorkspace()?.files[0]?.backendDocumentId).toBe("doc-A");
    await controller.selectWorkspace("B");
    expect(controller.state.selectedFileId).toBeNull();
    expect(controller.activeWorkspace()?.files[0]?.backendDocumentId).toBe("doc-B");
    expect(
      controller.state.workspaces.find((workspace) => workspace.id === "A")?.files[0]
        ?.backendDocumentId,
    ).toBe("doc-A");
  });
  it("keeps the active workspace when SDK switching fails", async () => {
    const controller = createWorkspaceController(
      undefined,
      client({
        switchWorkspace: async () => {
          throw new Error("denied");
        },
      }),
    );
    await controller.initializeSessions();
    await expect(controller.selectWorkspace("B")).resolves.toBe(false);
    expect(controller.state.activeWorkspaceId).toBe("A");
    expect(controller.state.workspaceError).toBe("denied");
  });

  it("keeps successful empty sessions idle and isolates fetched session details", async () => {
    const detail = {
      id: "session-10001",
      workspace_id: "10001",
      title: "Matching",
      workflow_id: "blank" as const,
      message_count: 0,
      messages: [],
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const controller = createWorkspaceController(
      undefined,
      client({
        fetchWorkspaceBootstrap: async () => ({
          user: {
            id: "u",
            username: "alice",
            email: "a@example.com",
            avatar: "",
            canAccessAllWorkspaces: false,
            isSystemAdmin: false,
          },
          activeWorkspaceId: "10001",
          workspaces: [record("10001")],
          tenantRequired: false,
          canCreateWorkspace: false,
        }),
        listSessions: async () => [
          {
            id: detail.id,
            workspace_id: "10001",
            title: detail.title,
            workflow_id: "blank",
            created_at: detail.created_at,
            updated_at: detail.updated_at,
            message_count: 0,
          },
        ],
        fetchSession: async () => detail,
      }),
    );
    await controller.initializeSessions();
    expect(controller.activeWorkspace()?.sessions.map((session) => session.id)).toEqual([
      detail.id,
    ]);
    expect(controller.activeWorkspace()?.sessionStatus).toBe("idle");
  });

  it("keeps files available when session loading fails", async () => {
    const controller = createWorkspaceController(
      undefined,
      client({
        listSessions: async () => {
          throw new Error("sessions failed");
        },
      }),
    );
    await controller.initializeSessions();
    expect(controller.activeWorkspace()?.fileStatus).toBe("idle");
    expect(controller.activeWorkspace()?.sessionError).toBe("sessions failed");
  });
  it("treats unknown roles as read-only", async () => {
    const controller = createWorkspaceController(
      undefined,
      client({
        fetchWorkspaceBootstrap: async () => ({
          user: {
            id: "u",
            username: "alice",
            email: "a@example.com",
            avatar: "",
            canAccessAllWorkspaces: false,
            isSystemAdmin: false,
          },
          activeWorkspaceId: "A",
          workspaces: [record("A", "custom")],
          tenantRequired: false,
          canCreateWorkspace: false,
        }),
      }),
    );
    await controller.initializeSessions();
    expect(controller.canWriteWorkspace()).toBe(false);
  });
});
