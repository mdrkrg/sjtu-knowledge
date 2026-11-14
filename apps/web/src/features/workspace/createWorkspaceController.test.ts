import { describe, expect, it, vi } from "vitest";
import type {
  DocumentResponse,
  KnowledgeCatalog,
  SessionDetail,
  WorkspaceCard,
} from "@/shared/contracts";
import { WorkspaceRequestError } from "./api";
import { createWorkspaceController } from "./createWorkspaceController";
import type { WorkspaceApiClient } from "./workspaceControllerTypes";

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
const contractTimestamps = {
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};
const cardContract = (overrides: Partial<WorkspaceCard> = {}): WorkspaceCard => ({
  id: "card-1",
  workspace_id: "A",
  content: "Insight",
  position: 0,
  ...contractTimestamps,
  ...overrides,
  source_session_id: overrides.source_session_id ?? null,
  source_message_id: overrides.source_message_id ?? null,
});
const knowledgeBaseContract = (
  overrides: Partial<import("@/shared/contracts").KnowledgeBaseDetail> = {},
) => ({
  id: "kb-1",
  name: "Knowledge",
  type: "document" as const,
  description: "",
  tenant_id: 1,
  is_pinned: false,
  ...contractTimestamps,
  ...overrides,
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
      errorMessage: "",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      processedAt: "2026-01-01T00:00:00Z",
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
      authMethod: "password",
    }),
    switchWorkspace: async (id) => record(id),
    createWorkspace: async () => ({ workspaceId: "created" }),
    listDocuments: async (id) => catalog(id),
    fetchDocument: async (_workspace, id) => ({
      id,
      name: id,
      parseAttempt: 1,
      revision: { markdownSha256: "markdown", imageManifestSha256: null, mappingSchemaVersion: 2 },
      sections: [],
    }),
    listSessions: async () => ({ items: [], next_cursor: null }),
    bootstrapSession: async (workspaceId) => ({
      id: `created-${workspaceId}`,
      workspace_id: workspaceId,
      title: "新对话",
      workflow_id: "blank",
      message_count: 0,
      active_turn: null,
      messages: { items: [], next_cursor: null },
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    }),
    createSession: async (request) => ({
      id: `created-${request.workspace_id}`,
      workspace_id: request.workspace_id,
      title: request.title ?? "新对话",
      workflow_id: request.workflow_id ?? "blank",
      message_count: 0,
      active_turn: null,
      messages: { items: [], next_cursor: null },
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    }),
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
    updateCard: async () => {
      throw new Error("unused");
    },
    deleteCard: async () => undefined,
    getCardSource: async () => {
      throw new Error("unused");
    },
    reorderCards: async () => [],
    streamChat: async () => undefined,
    uploadKnowledgeFile: async () => {
      throw new Error("unused");
    },
    getKnowledgeFileStatus: async () => {
      throw new Error("unused");
    },
    reparseKnowledgeFile: async () => {
      throw new Error("unused");
    },
    createKnowledgeBase: async () => {
      throw new Error("unused");
    },
    updateKnowledgeBase: async () => {
      throw new Error("unused");
    },
    deleteKnowledgeBase: async () => undefined,
    deleteKnowledgeFile: async () => undefined,
    toggleKnowledgeBasePin: async () => {
      throw new Error("unused");
    },
    ...overrides,
  };
}
const sessionDetail = (messages: import("@/shared/contracts").ChatMessage[] = []) => ({
  id: "session",
  workspace_id: "A",
  title: "Original title",
  workflow_id: "blank" as const,
  message_count: messages.length,
  active_turn: null,
  messages: { items: messages, next_cursor: null },
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});
async function loadedController(overrides: Partial<WorkspaceApiClient> = {}) {
  const controller = createWorkspaceController(
    undefined,
    client({
      listSessions: async () => ({
        items: [
          {
            id: "session",
            workspace_id: "A",
            title: "Original title",
            workflow_id: "blank",
            message_count: 0,
            active_turn: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        next_cursor: null,
      }),
      fetchSession: async () => sessionDetail(),
      ...overrides,
    }),
  );
  await controller.initializeSessions();
  return controller;
}
describe("workspace controller", () => {
  it("keeps the session auth method across directory initialization and refresh", async () => {
    const directory = {
      user: {
        id: "u",
        username: "alice",
        email: "a@example.com",
        avatar: "",
        canAccessAllWorkspaces: false,
        isSystemAdmin: false,
      },
      activeWorkspaceId: "A",
      workspaces: [record("A")],
      tenantRequired: false,
      canCreateWorkspace: false,
    };
    const fetchWorkspaceBootstrap = vi
      .fn<WorkspaceApiClient["fetchWorkspaceBootstrap"]>()
      .mockResolvedValueOnce({ ...directory, authMethod: "lti" })
      .mockResolvedValueOnce({ ...directory, authMethod: "oauth" });
    const controller = await loadedController({ fetchWorkspaceBootstrap });

    expect(controller.state.authMethod).toBe("lti");

    await expect(controller.refreshWorkspaceDirectory()).resolves.toBe(true);
    expect(controller.state.authMethod).toBe("oauth");
  });
  it("keeps persisted files visible when optional detailed status lookup fails", async () => {
    const controller = createWorkspaceController(
      undefined,
      client({
        listDocuments: async () => ({
          knowledgeBases: [{ id: "kb-A", name: "KB A" }],
          files: [
            {
              ...catalog("A").files[0]!,
              id: "doc-processing",
              knowledgeBaseId: "kb-A",
              parseStatus: "processing",
            },
          ],
        }),
        getKnowledgeFileStatus: async () => {
          throw new Error("spans unavailable");
        },
      }),
    );

    await controller.initializeSessions();

    expect(controller.activeWorkspace()?.files).toEqual([
      expect.objectContaining({ id: "doc-processing", currentStage: null, currentAttempt: null }),
    ]);
    controller.dispose();
  });
  it("loads catalog only for the active SDK workspace and resets preview on switch", async () => {
    const controller = createWorkspaceController(undefined, client());
    await controller.initializeSessions();
    expect(controller.activeWorkspace()?.files[0]).toMatchObject({
      backendDocumentId: "doc-A",
      retrievalSelected: true,
    });
    await controller.selectWorkspace("B");
    expect(controller.state.previewFileId).toBeNull();
    expect(controller.activeWorkspace()?.files[0]).toMatchObject({
      backendDocumentId: "doc-B",
      retrievalSelected: true,
    });
    expect(
      controller.state.workspaces.find((workspace) => workspace.id === "A")?.files[0]
        ?.backendDocumentId,
    ).toBe("doc-A");
  });

  it("reuses completed previews and coalesces the first load", async () => {
    let resolveDocument!: (value: DocumentResponse) => void;
    const fetchDocument = vi.fn(
      () =>
        new Promise<DocumentResponse>((resolve) => {
          resolveDocument = resolve;
        }),
    );
    const controller = createWorkspaceController(undefined, client({ fetchDocument }));
    await controller.initializeSessions();

    const first = controller.loadDocument("doc-A");
    const concurrent = controller.loadDocument("doc-A");
    expect(fetchDocument).toHaveBeenCalledTimes(1);
    resolveDocument({
      id: "doc-A",
      name: "A",
      parseAttempt: 1,
      revision: { markdownSha256: "markdown", imageManifestSha256: null, mappingSchemaVersion: 2 },
      sections: [{ id: "section", heading: "", level: 0, markdown: "Loaded" }],
    });
    await expect(Promise.all([first, concurrent])).resolves.toEqual([true, true]);

    await expect(controller.loadDocument("doc-A")).resolves.toBe(true);
    expect(fetchDocument).toHaveBeenCalledTimes(1);
  });

  it("preserves per-file retrieval selection across refresh and selects new files", async () => {
    let load = 0;
    const controller = createWorkspaceController(
      undefined,
      client({
        listDocuments: async () => {
          load += 1;
          const first = catalog("A");
          return load === 1
            ? first
            : {
                knowledgeBases: first.knowledgeBases,
                files: [...first.files, { ...first.files[0]!, id: "doc-new", name: "new" }],
              };
        },
      }),
    );
    await controller.initializeSessions();
    expect(controller.toggleFileRetrieval("doc-A")).toBe(true);
    expect(controller.activeWorkspace()?.files[0]?.retrievalSelected).toBe(false);

    await controller.refreshFiles();

    expect(controller.activeWorkspace()?.files).toEqual([
      expect.objectContaining({ id: "doc-A", retrievalSelected: false }),
      expect.objectContaining({ id: "doc-new", retrievalSelected: true }),
    ]);
  });
  it("updates retrieval selection only for matching files in the active workspace", async () => {
    const controller = await loadedController();

    expect(controller.setFileRetrievalSelection([], false)).toBe(false);
    expect(controller.setFileRetrievalSelection(["unknown", "doc-B"], false)).toBe(false);
    expect(controller.activeWorkspace()?.files[0]?.retrievalSelected).toBe(true);

    expect(controller.setFileRetrievalSelection(["doc-A", "doc-B"], false)).toBe(true);
    expect(controller.activeWorkspace()?.files[0]?.retrievalSelected).toBe(false);
    expect(controller.state.workspaces.find((workspace) => workspace.id === "B")?.files).toEqual(
      [],
    );
  });

  it("does not commit stale A loaders after switching A to B to A", async () => {
    const pending = new Map<string, Array<(value: KnowledgeCatalog) => void>>();
    const controller = createWorkspaceController(
      undefined,
      client({
        listDocuments: (id) => {
          let resolve: (value: KnowledgeCatalog) => void;
          const promise = new Promise<KnowledgeCatalog>((done) => {
            resolve = done;
          });
          const loaders = pending.get(id) ?? [];
          loaders.push(resolve!);
          pending.set(id, loaders);
          return promise;
        },
        listSessions: async () => ({ items: [], next_cursor: null }),
        listCards: async () => [],
      }),
    );
    const initialized = controller.initializeSessions();
    await Promise.resolve();
    pending.get("A")?.shift()?.(catalog("old-A"));
    await initialized;
    const switchingToB = controller.selectWorkspace("B");
    await Promise.resolve();
    pending.get("B")?.shift()?.(catalog("B"));
    await switchingToB;
    const switchingBackToA = controller.selectWorkspace("A");
    await Promise.resolve();
    pending.get("A")?.shift()?.(catalog("new-A"));
    await switchingBackToA;
    expect(controller.activeWorkspace()?.files[0]?.backendDocumentId).toBe("doc-new-A");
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

  it("opens an empty workspace in a temporary conversation without persisting it", async () => {
    const bootstrapSession = vi.fn();
    const createSession = vi.fn();
    const controller = createWorkspaceController(
      undefined,
      client({
        bootstrapSession,
        createSession,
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
          authMethod: "password",
        }),
      }),
    );

    await controller.initializeSessions();

    expect(bootstrapSession).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    expect(controller.activeWorkspace()).toMatchObject({
      sessionStatus: "idle",
      activeSessionId: null,
      temporarySessionActive: true,
      temporaryDraft: "",
      sessions: [],
    });
    expect(controller.activeSession()).toBeUndefined();
  });

  it("opens a temporary conversation for a viewer with workspace membership", async () => {
    const bootstrapSession = vi.fn();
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
          workspaces: [record("A", "viewer")],
          tenantRequired: false,
          canCreateWorkspace: false,
          authMethod: "password",
        }),
        bootstrapSession,
      }),
    );

    await controller.initializeSessions();

    expect(bootstrapSession).not.toHaveBeenCalled();
    expect(controller.activeWorkspace()).toMatchObject({
      activeSessionId: null,
      temporarySessionActive: true,
      sessionStatus: "idle",
    });
    expect(controller.canUseSessions()).toBe(true);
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
          authMethod: "password",
        }),
      }),
    );
    await controller.initializeSessions();
    expect(controller.canWriteWorkspace()).toBe(false);
  });

  it("refreshes the directory into a preferred workspace and falls back safely", async () => {
    let directory = {
      user: {
        id: "u",
        username: "alice",
        email: "a@example.com",
        avatar: "",
        canAccessAllWorkspaces: false,
        isSystemAdmin: false,
      },
      activeWorkspaceId: "A" as string | null,
      workspaces: [record("A"), record("B")],
      tenantRequired: false,
      canCreateWorkspace: true,
      authMethod: "password" as const,
    };
    const switched: string[] = [];
    const controller = createWorkspaceController(
      undefined,
      client({
        fetchWorkspaceBootstrap: async () => directory,
        switchWorkspace: async (id) => {
          switched.push(id);
          return record(id);
        },
      }),
    );
    await controller.initializeSessions();

    await expect(controller.refreshWorkspaceDirectory("B")).resolves.toBe(true);
    expect(controller.state.activeWorkspaceId).toBe("B");
    expect(switched.at(-1)).toBe("B");

    directory = { ...directory, activeWorkspaceId: "A", workspaces: [record("A")] };
    await expect(controller.refreshWorkspaceDirectory()).resolves.toBe(true);
    expect(controller.state.activeWorkspaceId).toBe("A");
    expect(switched.at(-1)).toBe("A");

    directory = { ...directory, activeWorkspaceId: null, workspaces: [] };
    await expect(controller.refreshWorkspaceDirectory()).resolves.toBe(true);
    expect(controller.state.activeWorkspaceId).toBeNull();
    expect(controller.state.workspaces).toEqual([]);
  });

  it("reuses one temporary draft across persisted session navigation", async () => {
    const createSession = vi.fn();
    const controller = await loadedController({ createSession });

    expect(controller.activateTemporarySession()).toBe(true);
    controller.setDraft("unfinished question");
    expect(controller.activeWorkspace()).toMatchObject({
      activeSessionId: null,
      temporarySessionActive: true,
      temporaryDraft: "unfinished question",
    });

    await expect(controller.selectSession("session")).resolves.toBe(true);
    expect(controller.activeSession()?.id).toBe("session");
    expect(controller.activeWorkspace()?.temporaryDraft).toBe("unfinished question");

    expect(controller.activateTemporarySession()).toBe(true);
    expect(controller.activeWorkspace()).toMatchObject({
      activeSessionId: null,
      temporarySessionActive: true,
      temporaryDraft: "unfinished question",
    });
    expect(createSession).not.toHaveBeenCalled();
  });

  it("activates a newly created session in its active workspace", async () => {
    const controller = await loadedController({
      createSession: async () => ({
        id: "B",
        workspace_id: "A",
        title: "Quiz 生成",
        workflow_id: "quiz",
        message_count: 0,
        active_turn: null,
        messages: { items: [], next_cursor: null },
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      }),
    });
    await expect(controller.createSession("quiz")).resolves.toBe("B");
    expect(controller.activeWorkspace()?.sessions.map((session) => session.id)).toEqual([
      "session",
      "B",
    ]);
    expect(controller.activeSession()?.id).toBe("B");
  });

  it("prevents duplicate session creation and preserves the active session on failure", async () => {
    let rejectCreate: ((reason: Error) => void) | undefined;
    const createSession = vi.fn(
      () =>
        new Promise<SessionDetail>((_, reject) => {
          rejectCreate = reject;
        }),
    );
    const controller = await loadedController({ createSession });

    const first = controller.createSession("blank");
    await expect(controller.createSession("blank")).resolves.toBeNull();
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(controller.activeWorkspace()?.sessionStatus).toBe("loading");

    rejectCreate?.(new Error("Create failed"));
    await expect(first).resolves.toBeNull();
    expect(controller.activeSession()?.id).toBe("session");
    expect(controller.activeWorkspace()).toMatchObject({
      sessionStatus: "error",
      sessionError: "Create failed",
    });
  });

  it("hydrates citations copied into a forked history", async () => {
    const fetchDocument = vi.fn(async (_workspace: string, id: string) => ({
      id,
      name: id,
      parseAttempt: 1,
      revision: {
        markdownSha256: "markdown",
        imageManifestSha256: null,
        mappingSchemaVersion: 2,
      },
      sections: [{ id: "section", heading: "Section", level: 1, markdown: "Evidence" }],
    }));
    const reference = {
      version: 2 as const,
      id: "reference",
      fingerprint: "fingerprint",
      kind: "sentence" as const,
      snapshot: { text: "Evidence", raw: "Evidence" },
      memberships: [],
      spans: [
        {
          documentId: "doc-A",
          sectionId: "section",
          chunkId: "chunk",
          parseAttempt: 1,
          revision: {
            markdownSha256: "markdown",
            imageManifestSha256: null,
            mappingSchemaVersion: 2,
          },
          source: { start: 0, end: 8, text: "Evidence" },
          rendered: { start: 0, end: 8, text: "Evidence" },
        },
      ],
    };
    const controller = await loadedController({
      fetchDocument,
      fetchSession: async () =>
        sessionDetail([
          {
            id: "assistant",
            sequence: 1,
            role: "assistant",
            parts: [{ type: "claim", text: "Claim", reference_ids: [reference.id] }],
            references: [reference],
            citation_status: "complete",
            created_at: "2026-01-01T00:00:00Z",
            turn_id: null,
            turn_status: null,
          },
        ]),
      forkSession: async (_sessionId, _messageId) => ({
        ...sessionDetail([
          {
            id: "assistant",
            sequence: 1,
            role: "assistant",
            parts: [{ type: "claim", text: "Claim", reference_ids: [reference.id] }],
            references: [reference],
            citation_status: "complete",
            created_at: "2026-01-01T00:00:00Z",
            turn_id: null,
            turn_status: null,
          },
        ]),
        id: "fork",
      }),
    });

    await expect(controller.forkSession("session", "assistant")).resolves.toEqual({
      status: "success",
      sessionId: "fork",
    });

    expect(fetchDocument).toHaveBeenCalledWith("A", "doc-A");
    expect(controller.activeSession()?.messages[0]?.content[0]).toMatchObject({
      type: "claim",
      citations: [
        {
          fileId: "doc-A",
          sectionId: "section",
          evidence: { start: 0, end: 8, text: "Evidence" },
        },
      ],
    });
  });

  it("prefills a user branch draft without sending and keeps source state on fork failure", async () => {
    const forkSession = vi.fn(async () => ({
      ...sessionDetail(),
      id: "fork",
      title: "Fork · Original title",
      messages: { items: [], next_cursor: null },
    }));
    const streamChat = vi.fn(async () => undefined);
    const controller = await loadedController({
      forkSession,
      streamChat,
      fetchSession: async () =>
        sessionDetail([
          {
            id: "question",
            sequence: 1,
            role: "user",
            parts: [{ type: "text", text: "Revise this question" }],
            references: [],
            created_at: "2026-01-01T00:00:00Z",
            turn_id: null,
            turn_status: null,
          },
        ]),
    });

    await expect(controller.forkSession("session", "question")).resolves.toEqual({
      status: "success",
      sessionId: "fork",
    });
    expect(forkSession).toHaveBeenCalledWith("session", "question");
    expect(controller.activeSession()).toMatchObject({
      id: "fork",
      title: "Fork · Original title",
      draft: "Revise this question",
      messages: [],
    });
    expect(streamChat).not.toHaveBeenCalled();

    const failed = await loadedController({
      fetchSession: async () =>
        sessionDetail([
          {
            id: "question",
            sequence: 1,
            role: "user",
            parts: [{ type: "text", text: "Question" }],
            references: [],
            created_at: "2026-01-01T00:00:00Z",
            turn_id: null,
            turn_status: null,
          },
        ]),
      forkSession: async () => {
        throw new WorkspaceRequestError(409, "Session busy", "SESSION_BUSY");
      },
    });
    await expect(failed.forkSession("session", "question")).resolves.toEqual({ status: "busy" });
    expect(failed.activeSession()?.id).toBe("session");
  });

  it("discards a created session returned for another workspace", async () => {
    const controller = await loadedController({
      createSession: async () => ({
        id: "B",
        workspace_id: "B",
        title: "Quiz 生成",
        workflow_id: "quiz",
        message_count: 0,
        active_turn: null,
        messages: { items: [], next_cursor: null },
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      }),
    });
    await expect(controller.createSession("quiz")).resolves.toBeNull();
    expect(controller.activeWorkspace()?.sessions.map((session) => session.id)).toEqual([
      "session",
    ]);
    expect(controller.activeSession()?.id).toBe("session");
  });

  it("creates one persisted session before sending a temporary draft", async () => {
    const events: string[] = [];
    const createSession = vi.fn(async (request) => {
      events.push("create");
      return {
        ...sessionDetail(),
        id: "first-real-session",
        workspace_id: request.workspace_id,
        title: request.title ?? "新对话",
        workflow_id: request.workflow_id ?? "blank",
      };
    });
    const streamChat = vi.fn(async (sessionId, request) => {
      events.push("send");
      expect(sessionId).toBe("first-real-session");
      expect(request.message).toBe("First question");
    });
    const controller = await loadedController({ createSession, streamChat });
    controller.activateTemporarySession();
    controller.setDraft(" First question ");

    await expect(controller.sendMessage()).resolves.toBe(false);

    expect(events).toEqual(["create", "send"]);
    expect(createSession).toHaveBeenCalledOnce();
    expect(controller.activeWorkspace()).toMatchObject({
      activeSessionId: "first-real-session",
      temporarySessionActive: false,
      temporaryDraft: "",
    });
    expect(controller.activeWorkspace()?.sessions.map((session) => session.id)).toEqual([
      "session",
      "first-real-session",
    ]);
  });

  it("updates the active session from accepted stream events", async () => {
    let handlers: import("@/shared/contracts").StreamHandlers | undefined;
    let resolveStream: (() => void) | undefined;
    let frameCallback: FrameRequestCallback | undefined;
    let nextFrameId = 0;
    const requestFrame = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frameCallback = callback;
        return ++nextFrameId;
      });
    const cancelFrame = vi.spyOn(globalThis, "cancelAnimationFrame");
    const controller = await loadedController({
      streamChat: async (sessionId, request, receivedHandlers) => {
        expect(sessionId).toBe("session");
        expect(request).toEqual({ message: "ZooKeeper?", knowledge_ids: ["doc-A"] });
        handlers = receivedHandlers;
        await new Promise<void>((resolve) => {
          resolveStream = resolve;
        });
      },
    });

    controller.setDraft("  ZooKeeper?  ");
    const sending = controller.sendMessage();
    expect(controller.activeSession()).toMatchObject({
      draft: "",
      responseStatus: "responding",
      responseError: null,
      messages: [
        {
          id: "pending-user-session-1",
          role: "user",
          deliveryState: "streaming",
          content: [{ type: "text", text: "ZooKeeper?" }],
        },
        {
          id: "streaming-session-1",
          role: "assistant",
          deliveryState: "streaming",
          content: [{ type: "text", text: "" }],
        },
      ],
    });
    await expect(controller.sendMessage()).resolves.toBe(false);

    handlers?.start({ turn_id: "turn", message_id: "user-message" });
    handlers?.title({ turn_id: "turn", title: "Generated title" });
    handlers?.delta({ turn_id: "turn", text: "Par" });
    handlers?.delta({ turn_id: "turn", text: "ti" });
    handlers?.delta({ turn_id: "turn", text: "al" });
    expect(requestFrame).toHaveBeenCalledTimes(1);
    expect(controller.activeSession()?.messages).toContainEqual({
      id: "streaming-session-1",
      role: "assistant",
      deliveryState: "streaming",
      content: [{ type: "text", text: "" }],
    });
    frameCallback?.(0);
    expect(controller.activeSession()?.messages).toContainEqual({
      id: "streaming-session-1",
      role: "assistant",
      deliveryState: "streaming",
      content: [{ type: "text", text: "Partial" }],
    });
    handlers?.delta({ turn_id: "turn", text: " discarded" });
    expect(requestFrame).toHaveBeenCalledTimes(2);
    handlers?.complete({
      turn_id: "turn",
      id: "assistant-message",
      role: "assistant",
      parts: [
        { type: "claim", text: "First", reference_ids: ["reference-one"] },
        { type: "claim", text: "Second", reference_ids: ["reference-two"] },
      ],
      references: [
        {
          version: 2,
          id: "reference-one",
          fingerprint: "fingerprint-one",
          kind: "sentence",
          snapshot: { text: "First", raw: "First" },
          memberships: [],
          spans: [
            {
              documentId: "doc-A",
              sectionId: "section",
              chunkId: "chunk-one",
              parseAttempt: 1,
              revision: {
                markdownSha256: "markdown",
                imageManifestSha256: null,
                mappingSchemaVersion: 2,
              },
              source: { start: 0, end: 5, text: "First" },
              rendered: { start: 0, end: 5, text: "First" },
            },
          ],
        },
        {
          version: 2,
          id: "reference-two",
          fingerprint: "fingerprint-two",
          kind: "sentence",
          snapshot: { text: "Second", raw: "Second" },
          memberships: [],
          spans: [
            {
              documentId: "doc-A",
              sectionId: "section",
              chunkId: "chunk-two",
              parseAttempt: 1,
              revision: {
                markdownSha256: "markdown",
                imageManifestSha256: null,
                mappingSchemaVersion: 2,
              },
              source: { start: 6, end: 12, text: "Second" },
              rendered: { start: 6, end: 12, text: "Second" },
            },
          ],
        },
      ],
      citation_status: "complete",
    });
    expect(cancelFrame).toHaveBeenCalledWith(2);
    resolveStream?.();

    await expect(sending).resolves.toBe(true);
    expect(controller.activeSession()).toMatchObject({
      title: "Generated title",
      draft: "",
      responseStatus: "idle",
      responseError: null,
    });
    expect(controller.activeSession()?.messages).toEqual([
      {
        id: "user-message",
        role: "user",
        content: [{ type: "text", text: "ZooKeeper?" }],
        deliveryState: "complete",
      },
      {
        id: "assistant-message",
        role: "assistant",
        deliveryState: "complete",
        content: [
          {
            type: "claim",
            text: "First",
            referenceIds: ["reference-one"],
            citations: [
              {
                key: JSON.stringify([
                  0,
                  ["reference-one"],
                  ["doc-A", "section", 1, JSON.stringify(["markdown", null, 2]), 0, 5],
                ]),
                ordinal: 1,
                referenceIds: ["reference-one"],
                snapshot: { text: "First", raw: "First" },
                spans: [
                  {
                    documentId: "doc-A",
                    sectionId: "section",
                    chunkId: "chunk-one",
                    parseAttempt: 1,
                    revision: {
                      markdownSha256: "markdown",
                      imageManifestSha256: null,
                      mappingSchemaVersion: 2,
                    },
                    source: { start: 0, end: 5, text: "First" },
                    rendered: { start: 0, end: 5, text: "First" },
                  },
                ],
                fileId: "doc-A",
                sectionId: "section",
                evidence: { start: 0, end: 5, text: "First" },
              },
            ],
          },
          {
            type: "claim",
            text: "Second",
            referenceIds: ["reference-two"],
            citations: [
              {
                key: JSON.stringify([
                  1,
                  ["reference-two"],
                  ["doc-A", "section", 1, JSON.stringify(["markdown", null, 2]), 6, 12],
                ]),
                ordinal: 2,
                referenceIds: ["reference-two"],
                snapshot: { text: "Second", raw: "Second" },
                spans: [
                  {
                    documentId: "doc-A",
                    sectionId: "section",
                    chunkId: "chunk-two",
                    parseAttempt: 1,
                    revision: {
                      markdownSha256: "markdown",
                      imageManifestSha256: null,
                      mappingSchemaVersion: 2,
                    },
                    source: { start: 6, end: 12, text: "Second" },
                    rendered: { start: 6, end: 12, text: "Second" },
                  },
                ],
                fileId: "doc-A",
                sectionId: "section",
                evidence: { start: 6, end: 12, text: "Second" },
              },
            ],
          },
        ],
        references: [
          {
            id: "reference-one",
            version: 2,
            snapshot: { text: "First", raw: "First" },
            kind: "sentence",
            spans: [
              {
                documentId: "doc-A",
                sectionId: "section",
                chunkId: "chunk-one",
                parseAttempt: 1,
                revision: {
                  markdownSha256: "markdown",
                  imageManifestSha256: null,
                  mappingSchemaVersion: 2,
                },
                source: { start: 0, end: 5, text: "First" },
                rendered: { start: 0, end: 5, text: "First" },
              },
            ],
          },
          {
            id: "reference-two",
            version: 2,
            snapshot: { text: "Second", raw: "Second" },
            kind: "sentence",
            spans: [
              {
                documentId: "doc-A",
                sectionId: "section",
                chunkId: "chunk-two",
                parseAttempt: 1,
                revision: {
                  markdownSha256: "markdown",
                  imageManifestSha256: null,
                  mappingSchemaVersion: 2,
                },
                source: { start: 6, end: 12, text: "Second" },
                rendered: { start: 6, end: 12, text: "Second" },
              },
            ],
          },
        ],
        citationStatus: "complete",
      },
    ]);
  });

  it("loads citation documents and merges adjacent references when generation completes", async () => {
    const fetchDocument = vi.fn(async (_workspace: string, id: string) => ({
      id,
      name: id,
      parseAttempt: 1,
      revision: {
        markdownSha256: "markdown",
        imageManifestSha256: null,
        mappingSchemaVersion: 2,
      },
      sections: [{ id: "section", heading: "Section", level: 1, markdown: "First Second" }],
    }));
    const reference = (id: string, start: number, end: number, text: string) => ({
      version: 2 as const,
      id,
      fingerprint: `fingerprint-${id}`,
      kind: "sentence" as const,
      snapshot: { text, raw: text },
      memberships: [],
      spans: [
        {
          documentId: "doc-A",
          sectionId: "section",
          chunkId: `chunk-${id}`,
          parseAttempt: 1,
          revision: {
            markdownSha256: "markdown",
            imageManifestSha256: null,
            mappingSchemaVersion: 2,
          },
          source: { start, end, text },
          rendered: { start, end, text },
        },
      ],
    });
    const controller = await loadedController({
      fetchDocument,
      streamChat: async (_sessionId, _request, handlers) => {
        handlers.start({ turn_id: "turn", message_id: "user-message" });
        handlers.complete({
          turn_id: "turn",
          id: "assistant-message",
          role: "assistant",
          parts: [
            {
              type: "claim",
              text: "Combined claim",
              reference_ids: ["reference-one", "reference-two"],
            },
          ],
          references: [
            reference("reference-one", 0, 5, "First"),
            reference("reference-two", 6, 12, "Second"),
          ],
          citation_status: "complete",
        });
      },
    });
    controller.setDraft("Merge citations");

    await expect(controller.sendMessage()).resolves.toBe(true);

    expect(fetchDocument).toHaveBeenCalledWith("A", "doc-A");
    const part = controller.activeSession()?.messages.at(-1)?.content[0];
    expect(part).toMatchObject({
      type: "claim",
      citations: [
        {
          referenceIds: ["reference-one", "reference-two"],
          evidence: { start: 0, end: 12, text: "First Second" },
        },
      ],
    });
  });

  it("sends an explicit empty scope after every ready file is unchecked", async () => {
    const requests: Array<{ message: string; knowledge_ids: string[] }> = [];
    const controller = await loadedController({
      streamChat: async (_sessionId, request, handlers) => {
        requests.push(request);
        handlers.start({ turn_id: "turn", message_id: "user-message" });
        handlers.complete({
          turn_id: "turn",
          id: "assistant",
          role: "assistant",
          parts: [],
          references: [],
          citation_status: "complete",
        });
      },
    });
    expect(controller.toggleFileRetrieval("doc-A")).toBe(true);
    controller.setDraft("No evidence");

    await expect(controller.sendMessage()).resolves.toBe(true);

    expect(requests).toEqual([{ message: "No evidence", knowledge_ids: [] }]);
  });
  it("persists degraded citation status and diagnostics from the completed response", async () => {
    const controller = await loadedController({
      streamChat: async (_sessionId, _request, handlers) => {
        handlers.start({ turn_id: "turn", message_id: "user-message" });
        handlers.warning?.({
          turn_id: "turn",
          code: "citation_degraded",
          malformed_tag_count: 1,
          unknown_id_count: 2,
          duplicate_id_count: 0,
          unbound_tag_count: 1,
          missing_citation_count: 0,
        });
        handlers.complete({
          turn_id: "turn",
          id: "assistant",
          role: "assistant",
          parts: [{ type: "text", text: "Partial answer" }],
          references: [],
          citation_status: "degraded",
          citation_diagnostics: {
            malformedTagCount: 1,
            unknownIdCount: 2,
            duplicateIdCount: 0,
            unboundTagCount: 1,
            missingCitationCount: 0,
          },
        });
      },
    });
    controller.setDraft("Needs citations");

    await expect(controller.sendMessage()).resolves.toBe(true);

    expect(controller.activeSession()?.messages.at(-1)).toMatchObject({
      citationStatus: "degraded",
      citationDiagnostics: {
        malformedTagCount: 1,
        unknownIdCount: 2,
        duplicateIdCount: 0,
        unboundTagCount: 1,
        missingCitationCount: 0,
      },
    });
  });
  it("loads and caches the source attempt across a failed-attempt gap", async () => {
    const fetchDocument = vi.fn(async (_workspace: string, id: string, attempt?: number) => ({
      id,
      name: id,
      parseAttempt: attempt ?? 3,
      revision: {
        markdownSha256: attempt ? "markdown-v1" : "markdown-v2",
        imageManifestSha256: null,
        mappingSchemaVersion: 2,
      },
      sections: [
        {
          id: "section",
          heading: "Section",
          level: 1,
          markdown: attempt ? "Original evidence" : "Changed evidence",
        },
      ],
    }));
    const controller = await loadedController({
      fetchDocument,
      fetchSession: async () =>
        sessionDetail([
          {
            id: "assistant",
            sequence: 1,
            role: "assistant",
            created_at: "2026-01-01T00:00:00Z",
            turn_id: "turn",
            turn_status: "completed",
            parts: [{ type: "claim", text: "Claim", reference_ids: ["reference"] }],
            references: [
              {
                version: 2,
                id: "reference",
                fingerprint: "fingerprint",
                kind: "sentence",
                snapshot: { text: "Original", raw: "Original" },
                memberships: [],
                spans: [
                  {
                    documentId: "doc-A",
                    sectionId: "section",
                    chunkId: "chunk",
                    parseAttempt: 1,
                    revision: {
                      markdownSha256: "markdown-v1",
                      imageManifestSha256: null,
                      mappingSchemaVersion: 2,
                    },
                    source: { start: 0, end: 8, text: "Original" },
                    rendered: { start: 0, end: 8, text: "Original" },
                  },
                ],
              },
            ],
            citation_status: "complete",
          },
        ]),
    });
    const part = controller.activeSession()?.messages[0]?.content[0];
    const citation = part?.type === "claim" ? part.citations[0] : undefined;

    expect(controller.activateReference("assistant", citation!)).toBe(true);
    await vi.waitFor(() =>
      expect(controller.activeWorkspace()?.files[0]?.historicalDocuments?.[1]).toBeDefined(),
    );
    expect(fetchDocument.mock.calls.filter((call) => call[2] === 1)).toHaveLength(1);
    expect(fetchDocument.mock.calls.filter((call) => call[2] === 2)).toHaveLength(0);
    expect(controller.state.activeReference?.documentView).toBe("historical");
    expect(
      controller.activateReference("assistant", controller.state.activeReference!.citation),
    ).toBe(true);
    expect(fetchDocument.mock.calls.filter((call) => call[2] === 1)).toHaveLength(1);
  });

  it("opens referenced files for preview without changing retrieval selection", async () => {
    const controller = await loadedController({
      fetchSession: async () =>
        sessionDetail([
          {
            id: "assistant",
            sequence: 1,
            role: "assistant",
            created_at: "2026-01-01T00:00:00Z",
            turn_id: "turn",
            turn_status: "completed",
            parts: [{ type: "claim", text: "Claim", reference_ids: ["reference"] }],
            references: [
              {
                version: 2,
                id: "reference",
                fingerprint: "reference",
                kind: "sentence",
                snapshot: { text: "Claim", raw: "Claim" },
                memberships: [],
                spans: [
                  {
                    documentId: "doc-A",
                    sectionId: "section",
                    chunkId: "chunk",
                    parseAttempt: 1,
                    revision: {
                      markdownSha256: "markdown",
                      imageManifestSha256: null,
                      mappingSchemaVersion: 2,
                    },
                    source: { start: 0, end: 5, text: "Claim" },
                    rendered: { start: 0, end: 5, text: "Claim" },
                  },
                ],
              },
            ],
            citation_status: "complete",
          },
        ]),
    });
    expect(controller.toggleFileRetrieval("doc-A")).toBe(true);

    const part = controller.activeSession()?.messages[0]?.content[0];
    const citation = part?.type === "claim" ? part.citations[0] : undefined;
    expect(citation).toBeDefined();
    expect(controller.activateReference("assistant", citation!)).toBe(true);

    expect(controller.state.previewFileId).toBe("doc-A");
    expect(controller.activeWorkspace()?.files[0]?.retrievalSelected).toBe(false);
  });

  it("restores an unaccepted submission after a transport failure", async () => {
    const controller = await loadedController({
      streamChat: async () => {
        throw new Error("Network failed");
      },
    });

    controller.setDraft("Retry me");
    await expect(controller.sendMessage()).resolves.toBe(false);
    expect(controller.activeSession()).toMatchObject({
      draft: "Retry me",
      responseStatus: "idle",
      responseError: "Network failed",
      messages: [],
    });
  });

  it("reconciles an orphaned active turn after refresh and allows another message", async () => {
    vi.useFakeTimers();
    try {
      const acceptedUser = {
        id: "accepted-user",
        sequence: 1,
        role: "user" as const,
        parts: [{ type: "text" as const, text: "Interrupted question" }],
        references: [],
        citation_status: null,
        created_at: "2026-01-01T00:00:00Z",
        turn_id: "orphan-turn",
        turn_status: "streaming" as const,
      };
      const fetchSession = vi
        .fn<WorkspaceApiClient["fetchSession"]>()
        .mockResolvedValueOnce({
          ...sessionDetail([acceptedUser]),
          active_turn: { id: "orphan-turn", status: "streaming" },
        })
        .mockResolvedValueOnce({
          ...sessionDetail([{ ...acceptedUser, turn_status: "cancelled" }]),
          active_turn: null,
        });
      const streamChat = vi.fn<WorkspaceApiClient["streamChat"]>(
        async (_sessionId, _request, handlers) => {
          handlers.start({ turn_id: "new-turn", message_id: "new-user" });
          handlers.complete({
            turn_id: "new-turn",
            id: "new-answer",
            role: "assistant",
            parts: [{ type: "text", text: "Recovered answer" }],
            references: [],
            citation_status: "complete",
          });
        },
      );
      const controller = await loadedController({ fetchSession, streamChat });
      controller.setDraft("Next question");

      expect(controller.activeSession()).toMatchObject({
        activeTurn: { id: "orphan-turn", status: "streaming" },
        responseStatus: "responding",
        draft: "Next question",
      });
      await vi.advanceTimersByTimeAsync(500);

      expect(controller.activeSession()).toMatchObject({
        activeTurn: null,
        responseStatus: "idle",
        draft: "Next question",
      });
      expect(controller.activeSession()?.messages).toEqual([
        expect.objectContaining({ id: "accepted-user", role: "user" }),
      ]);
      await expect(controller.sendMessage()).resolves.toBe(true);
      expect(streamChat).toHaveBeenCalledTimes(1);
      expect(
        controller.activeSession()?.messages.filter((message) => message.role === "assistant"),
      ).toEqual([expect.objectContaining({ id: "new-answer" })]);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("hydrates a remotely completed orphaned turn exactly once", async () => {
    vi.useFakeTimers();
    try {
      const acceptedUser = {
        id: "accepted-user",
        sequence: 1,
        role: "user" as const,
        parts: [{ type: "text" as const, text: "Interrupted question" }],
        references: [],
        citation_status: null,
        created_at: "2026-01-01T00:00:00Z",
        turn_id: "orphan-turn",
        turn_status: "streaming" as const,
      };
      const completedAnswer = {
        id: "completed-answer",
        sequence: 2,
        role: "assistant" as const,
        parts: [{ type: "text" as const, text: "Durable answer" }],
        references: [],
        citation_status: "complete" as const,
        created_at: "2026-01-01T00:00:01Z",
        turn_id: "orphan-turn",
        turn_status: "completed" as const,
      };
      const fetchSession = vi
        .fn<WorkspaceApiClient["fetchSession"]>()
        .mockResolvedValueOnce({
          ...sessionDetail([acceptedUser]),
          active_turn: { id: "orphan-turn", status: "streaming" },
        })
        .mockResolvedValueOnce(sessionDetail([acceptedUser, completedAnswer]));
      const controller = await loadedController({ fetchSession });

      await vi.advanceTimersByTimeAsync(500);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(fetchSession).toHaveBeenCalledTimes(2);
      expect(controller.activeSession()).toMatchObject({
        activeTurn: null,
        responseStatus: "idle",
      });
      expect(
        controller.activeSession()?.messages.filter((message) => message.id === "completed-answer"),
      ).toHaveLength(1);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an accepted user message after a terminal stream error", async () => {
    const controller = await loadedController({
      streamChat: async (_sessionId, _request, handlers) => {
        handlers.start({ turn_id: "turn", message_id: "user-message" });
        handlers.error({
          turn_id: "turn",
          code: "provider_error",
          message: "Provider failed",
          retryable: false,
        });
      },
    });

    controller.setDraft("Accepted request");
    await expect(controller.sendMessage()).resolves.toBe(false);
    expect(controller.activeSession()).toMatchObject({
      draft: "",
      responseStatus: "idle",
      responseError: "Provider failed",
    });
    expect(controller.activeSession()?.messages).toEqual([
      {
        id: "user-message",
        role: "user",
        deliveryState: "complete",
        content: [{ type: "text", text: "Accepted request" }],
      },
    ]);
  });

  it("removes partial assistant output when an accepted stream ends with an error", async () => {
    const controller = await loadedController({
      streamChat: async (_sessionId, _request, handlers) => {
        handlers.start({ turn_id: "turn", message_id: "user-message" });
        handlers.delta({ turn_id: "turn", text: "Partial" });
        handlers.error({
          turn_id: "turn",
          code: "provider_error",
          message: "Provider failed",
          retryable: false,
        });
      },
    });

    controller.setDraft("Accepted request");
    await expect(controller.sendMessage()).resolves.toBe(false);
    expect(controller.activeSession()?.messages).toEqual([
      {
        id: "user-message",
        role: "user",
        deliveryState: "complete",
        content: [{ type: "text", text: "Accepted request" }],
      },
    ]);
  });
  it("validates and renames sessions through the controller boundary", async () => {
    const renameSession = vi.fn(async (_id: string, title: string) => ({
      ...sessionDetail(),
      title,
    }));
    const controller = await loadedController({ renameSession });

    await expect(controller.renameSession("session", " ")).resolves.toBe("empty-name");
    await expect(controller.renameSession("session", "x".repeat(81))).resolves.toBe(
      "name-too-long",
    );
    await expect(controller.renameSession("session", " Renamed ")).resolves.toBe("renamed");
    expect(renameSession).toHaveBeenCalledWith("session", "Renamed");
    expect(controller.activeSession()?.title).toBe("Renamed");
    await expect(controller.deleteSession("missing")).resolves.toEqual({ status: "not-found" });
  });

  it("deletes the current session into a fresh temporary conversation", async () => {
    const createSession = vi.fn();
    const deleteSession = vi.fn(async () => undefined);
    const controller = await loadedController({ deleteSession, createSession });
    controller.activateTemporarySession();
    controller.setDraft("discard me");
    await controller.selectSession("session");

    await expect(controller.deleteSession("session")).resolves.toEqual({ status: "success" });

    expect(deleteSession).toHaveBeenCalledWith("session");
    expect(createSession).not.toHaveBeenCalled();
    expect(controller.activeWorkspace()).toMatchObject({
      activeSessionId: null,
      temporarySessionActive: true,
      temporaryDraft: "",
      sessions: [],
    });
  });

  it("respects newer navigation while deletion is pending", async () => {
    let resolveDelete: (() => void) | undefined;
    const controller = await loadedController({
      deleteSession: () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
      listSessions: async () => ({
        items: [
          { ...sessionDetail(), id: "session" },
          { ...sessionDetail(), id: "other", title: "Other" },
        ],
        next_cursor: null,
      }),
      fetchSession: async (id) => ({ ...sessionDetail(), id, title: "Other" }),
    });

    const deletion = controller.deleteSession("session");
    expect(controller.isSessionDeleting("session")).toBe(true);
    await expect(controller.selectSession("session")).resolves.toBe(false);
    await expect(controller.selectSession("other")).resolves.toBe(true);
    resolveDelete?.();
    await expect(deletion).resolves.toEqual({ status: "success" });

    expect(controller.activeSession()?.id).toBe("other");
    expect(controller.activeWorkspace()?.temporarySessionActive).toBe(false);
    expect(controller.isSessionDeleting("session")).toBe(false);
  });

  it("preserves current navigation when deleting another session", async () => {
    const deleteSession = vi.fn(async () => undefined);
    const controller = await loadedController({
      deleteSession,
      listSessions: async () => ({
        items: [
          { ...sessionDetail(), id: "session" },
          { ...sessionDetail(), id: "other", title: "Other" },
        ],
        next_cursor: null,
      }),
    });
    controller.setDraft("keep me");

    await expect(controller.deleteSession("other")).resolves.toEqual({ status: "success" });
    expect(controller.activeSession()).toMatchObject({ id: "session", draft: "keep me" });
    expect(controller.activeWorkspace()?.sessions.map((item) => item.id)).toEqual(["session"]);
  });

  it.each([
    [new WorkspaceRequestError(409, "Session busy", "SESSION_BUSY"), "busy"],
    [new WorkspaceRequestError(404, "Session not found", "SESSION_NOT_FOUND"), "not-found"],
    [new Error("offline"), "failure"],
  ] as const)("preserves session state for failed deletion %s", async (error, status) => {
    const controller = await loadedController({
      deleteSession: async () => {
        throw error;
      },
    });
    await expect(controller.deleteSession("session")).resolves.toEqual({ status });
    expect(controller.activeSession()?.id).toBe("session");
    expect(controller.activeWorkspace()?.sessionError).toBeNull();
  });

  it("returns not-found when renaming fails", async () => {
    const controller = await loadedController({
      renameSession: async () => {
        throw new Error("gone");
      },
    });

    await expect(controller.renameSession("session", "Renamed")).resolves.toBe("not-found");
  });

  it("creates and reorders cards while rejecting foreign or empty results", async () => {
    const createCard = vi.fn(
      async (
        _workspaceId: string,
        content: string,
        sourceSessionId: string,
        sourceMessageId: string,
      ) =>
        cardContract({
          content,
          source_session_id: sourceSessionId,
          source_message_id: sourceMessageId,
        }),
    );
    const reorderCards = vi.fn(async () => [
      cardContract({ source_session_id: "session", source_message_id: "message" }),
    ]);
    const controller = await loadedController({ createCard, reorderCards });

    await expect(controller.createCardFromSelection(" ", "session", "message")).resolves.toBeNull();
    await expect(
      controller.createCardFromSelection(" Insight ", "session", "message"),
    ).resolves.toBe("card-1");
    expect(createCard).toHaveBeenCalledWith("A", "Insight", "session", "message");
    await expect(controller.reorderCards(["card-1"])).resolves.toBe(true);
    expect(controller.activeWorkspace()?.cards).toEqual([
      expect.objectContaining({
        id: "card-1",
        workspaceId: "A",
        content: "Insight",
        position: 0,
        sourceSessionId: "session",
        sourceMessageId: "message",
        sourceStatus: "idle",
      }),
    ]);
  });

  it("rejects card responses from another workspace", async () => {
    const controller = await loadedController({
      createCard: async () =>
        cardContract({ id: "foreign", workspace_id: "B", content: "Foreign" }),
      reorderCards: async () => [
        cardContract({ id: "foreign", workspace_id: "B", content: "Foreign" }),
      ],
    });

    await expect(
      controller.createCardFromSelection("Foreign", "session", "message"),
    ).resolves.toBeNull();
    await expect(controller.reorderCards(["foreign"])).resolves.toBe(false);
  });

  it("creates, updates, pins, and deletes knowledge bases", async () => {
    const createKnowledgeBase = vi.fn(async () =>
      knowledgeBaseContract({ id: "kb-new", name: "New" }),
    );
    const updateKnowledgeBase = vi.fn(async () => knowledgeBaseContract({ name: "Updated" }));
    const toggleKnowledgeBasePin = vi.fn(async () => knowledgeBaseContract({ is_pinned: true }));
    const deleteKnowledgeBase = vi.fn(async () => undefined);
    const controller = await loadedController({
      fetchWorkspaceBootstrap: async () => ({
        user: {
          id: "u",
          username: "alice",
          email: "a@example.com",
          avatar: "",
          canAccessAllWorkspaces: false,
          isSystemAdmin: false,
        },
        activeWorkspaceId: "1",
        workspaces: [record("1")],
        tenantRequired: false,
        canCreateWorkspace: false,
        authMethod: "password",
      }),
      listDocuments: async () => ({
        knowledgeBases: [{ id: "kb-1", name: "Knowledge", tenant_id: 1 }],
        files: [],
      }),
      createKnowledgeBase,
      updateKnowledgeBase,
      toggleKnowledgeBasePin,
      deleteKnowledgeBase,
    });

    await expect(controller.createKnowledgeBase({ name: "New" })).resolves.toBe(true);
    await expect(controller.updateKnowledgeBase("kb-1", { name: "Updated" })).resolves.toBe(true);
    await expect(controller.toggleKnowledgeBasePin("kb-1")).resolves.toBe(true);
    await expect(controller.deleteKnowledgeBase("kb-1")).resolves.toBe(true);
    expect(createKnowledgeBase).toHaveBeenCalledWith("1", { name: "New" });
    expect(deleteKnowledgeBase).toHaveBeenCalledWith("1", "kb-1");
    expect(controller.activeWorkspace()?.knowledgeBases.some(({ id }) => id === "kb-1")).toBe(
      false,
    );
  });

  it("surfaces knowledge-base mutations that fail or return foreign ownership", async () => {
    const controller = await loadedController({
      createKnowledgeBase: async () =>
        knowledgeBaseContract({ id: "foreign", name: "Foreign", tenant_id: 2 }),
      updateKnowledgeBase: async () => {
        throw new Error("update failed");
      },
      toggleKnowledgeBasePin: async () => knowledgeBaseContract({ id: "kb-A", name: "A" }),
      deleteKnowledgeBase: async () => {
        throw new Error("delete failed");
      },
    });

    await expect(controller.createKnowledgeBase({ name: "Foreign" })).resolves.toBe(false);
    await expect(controller.updateKnowledgeBase("kb-A", { name: "No" })).resolves.toBe(false);
    await expect(controller.toggleKnowledgeBasePin("kb-A")).resolves.toBe(false);
    await expect(controller.deleteKnowledgeBase("kb-A")).resolves.toBe(false);
    expect(controller.activeWorkspace()?.knowledgeBaseError).toBe("delete failed");
  });
});

describe("knowledge-file lifecycle", () => {
  const status = (
    id: string,
    parseStatus: "processing" | "completed" | "failed" = "processing",
  ) => ({
    id,
    knowledgeBaseId: "kb-A",
    name: `${id}.txt`,
    fileType: "Text",
    sizeBytes: 1,
    parseStatus,
    enableStatus: parseStatus === "completed" ? "enabled" : "disabled",
    errorMessage: parseStatus === "failed" ? "parse failed" : "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    processedAt: parseStatus === "completed" ? "2026-01-01T00:00:01Z" : null,
  });

  it("keeps one stable row and limits uploads to three", async () => {
    const pending: Array<(value: ReturnType<typeof status>) => void> = [];
    const upload = vi.fn(
      (_workspaceId: string, _knowledgeBaseId: string, file: File) =>
        new Promise<ReturnType<typeof status>>((resolve) =>
          pending.push((value) => resolve({ ...value, name: file.name })),
        ),
    );
    const controller = await loadedController({ uploadKnowledgeFile: upload });
    const operation = controller.uploadFiles("kb-A", [
      new File(["1"], "first.txt", { lastModified: 1 }),
      new File(["2"], "second.txt", { lastModified: 2 }),
      new File(["3"], "third.txt", { lastModified: 3 }),
      new File(["4"], "fourth.txt", { lastModified: 4 }),
    ]);

    expect(upload).toHaveBeenCalledTimes(3);
    expect(
      controller
        .activeWorkspace()
        ?.files.slice(0, 4)
        .map((file) => file.uploadState),
    ).toEqual(["uploading", "uploading", "uploading", "queued"]);
    const stableId = controller.activeWorkspace()?.files[0]?.id;
    pending[0]?.(status("doc-first"));
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(4));
    expect(controller.activeWorkspace()?.files[0]).toMatchObject({
      id: stableId,
      backendDocumentId: "doc-first",
      uploadState: "uploaded",
      retrievalSelected: true,
    });
    for (const [index, resolve] of pending.slice(1).entries()) resolve(status(`doc-${index + 2}`));
    await operation;
    controller.dispose();
  });

  it("rejects duplicate local file identity but permits the same name", async () => {
    const upload = vi.fn(async (_workspaceId: string, _knowledgeBaseId: string, file: File) =>
      status(`doc-${file.lastModified}`),
    );
    const controller = await loadedController({ uploadKnowledgeFile: upload });
    const duplicate = new File(["a"], "notes.txt", { lastModified: 1 });
    await controller.uploadFiles("kb-A", [
      duplicate,
      duplicate,
      new File(["b"], "notes.txt", { lastModified: 2 }),
    ]);
    expect(upload).toHaveBeenCalledTimes(2);
    controller.dispose();
  });

  it("polls persisted processing files, recovers with backoff, and preserves parse state", async () => {
    vi.useFakeTimers();
    try {
      const getStatus = vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce(status("doc-processing"));
      const controller = await loadedController({
        listDocuments: async () => ({
          knowledgeBases: [{ id: "kb-A", name: "A" }],
          files: [{ ...status("doc-processing"), filePath: "processing.txt" }],
        }),
        getKnowledgeFileStatus: getStatus,
      });
      expect(controller.activeWorkspace()?.files[0]).toMatchObject({
        parseStatus: "processing",
        syncError: "状态暂无法同步",
      });
      await vi.advanceTimersByTimeAsync(1_999);
      expect(getStatus).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(getStatus).toHaveBeenCalledTimes(2);
      expect(controller.activeWorkspace()?.files[0]).toMatchObject({
        parseStatus: "processing",
        syncError: "",
      });
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses ready-only selection and restores it per user and workspace", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    try {
      const files = [
        { ...catalog("A").files[0]!, id: "ready", knowledgeBaseId: "kb-A" },
        {
          ...catalog("A").files[0]!,
          id: "processing",
          knowledgeBaseId: "kb-A",
          parseStatus: "processing" as const,
        },
      ];
      const overrides = {
        listDocuments: async () => ({ knowledgeBases: [{ id: "kb-A", name: "A" }], files }),
      };
      const first = await loadedController(overrides);
      expect(first.toggleFileRetrieval("processing")).toBe(false);
      expect(first.toggleFileRetrieval("ready")).toBe(true);
      first.dispose();

      const restored = await loadedController(overrides);
      expect(restored.activeWorkspace()?.files.find((file) => file.id === "ready")).toMatchObject({
        retrievalSelected: false,
      });
      expect(
        restored.activeWorkspace()?.files.find((file) => file.id === "processing"),
      ).toMatchObject({ retrievalSelected: true });
      restored.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("retries parse failures in place and deletes a late upload result after cancellation", async () => {
    let finishUpload!: (value: ReturnType<typeof status>) => void;
    const remove = vi.fn(async () => undefined);
    const reparse = vi.fn(async () => status("failed-doc"));
    const controller = await loadedController({
      listDocuments: async () => ({
        knowledgeBases: [{ id: "kb-A", name: "A" }],
        files: [
          {
            ...status("failed-doc", "failed"),
            filePath: "failed.txt",
          },
        ],
      }),
      uploadKnowledgeFile: async () =>
        new Promise<ReturnType<typeof status>>((resolve) => {
          finishUpload = resolve;
        }),
      reparseKnowledgeFile: reparse,
      deleteKnowledgeFile: remove,
    });
    await expect(controller.retryFile("failed-doc")).resolves.toBe(true);
    expect(reparse).toHaveBeenCalledWith("A", "kb-A", "failed-doc");

    const uploading = controller.uploadFiles("kb-A", [new File(["x"], "late.txt")]);
    const localId =
      controller.activeWorkspace()?.files[0]?.name === "late.txt"
        ? controller.activeWorkspace()?.files[0]?.id
        : undefined;
    expect(localId).toBeTruthy();
    await expect(controller.deleteKnowledgeFile(localId ?? "")).resolves.toBe(true);
    finishUpload(status("late-doc"));
    await uploading;
    expect(remove).toHaveBeenCalledWith("A", "kb-A", "late-doc");
    expect(controller.activeWorkspace()?.files.some((file) => file.name === "late.txt")).toBe(
      false,
    );
    controller.dispose();
  });
});

describe("workspace card controller", () => {
  // Spec FR-1 and AC-1: selection creation sends immutable source IDs and updates local cards.
  it("creates an anchored card from a persisted message selection", async () => {
    const createCard = vi.fn(async () => ({
      id: "card",
      workspace_id: "A",
      content: "Selected text",
      position: 0,
      source_session_id: "session",
      source_message_id: "message",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    }));
    const controller = await loadedController({ createCard });

    await expect(
      controller.createCardFromSelection(" Selected text ", "session", "message"),
    ).resolves.toBe("card");

    expect(createCard).toHaveBeenCalledWith("A", "Selected text", "session", "message");
    expect(controller.activeWorkspace()?.cards).toEqual([
      expect.objectContaining({
        id: "card",
        content: "Selected text",
        sourceSessionId: "session",
        sourceMessageId: "message",
        sourceStatus: "idle",
      }),
    ]);
  });

  // Spec FR-1: a failed card create leaves the current chat and cards unchanged.
  it("isolates card creation failure from the active conversation", async () => {
    const existing = {
      id: "existing-card",
      workspace_id: "A",
      content: "Existing",
      position: 0,
      source_session_id: "session",
      source_message_id: "message",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const createCard = vi.fn(async () => {
      throw new Error("Create failed");
    });
    const streamChat = vi.fn(async (_sessionId, _request, handlers) => {
      handlers.start({ turn_id: "turn", message_id: "user-message" });
      handlers.complete({
        turn_id: "turn",
        id: "assistant-message",
        role: "assistant",
        parts: [{ type: "text", text: "Reply" }],
        references: [],
        citation_status: "complete",
      });
    });
    const controller = await loadedController({
      listCards: async () => [existing],
      createCard,
      streamChat,
    });
    const activeSession = controller.activeSession();

    await expect(
      controller.createCardFromSelection("Selected text", "session", "message"),
    ).resolves.toBeNull();

    expect(controller.activeSession()).toBe(activeSession);
    expect(controller.activeWorkspace()?.cards).toEqual([
      expect.objectContaining({ id: "existing-card", content: "Existing" }),
    ]);

    controller.setDraft("Continue chatting");
    await expect(controller.sendMessage()).resolves.toBe(true);
    expect(streamChat).toHaveBeenCalledOnce();
    expect(controller.activeSession()?.messages).toContainEqual(
      expect.objectContaining({ id: "assistant-message" }),
    );
  });

  // Board layout regression: reordering must preserve keyed Card identities for DOM reuse.
  it("reorders cards without replacing their model identities", async () => {
    const first = {
      id: "first-card",
      workspace_id: "A",
      content: "First",
      position: 0,
      source_session_id: "session",
      source_message_id: "first-message",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const second = {
      id: "second-card",
      workspace_id: "A",
      content: "Second",
      position: 1,
      source_session_id: "session",
      source_message_id: "second-message",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const controller = await loadedController({
      listCards: async () => [first, second],
      reorderCards: async () => [
        { ...second, position: 0 },
        { ...first, position: 1 },
      ],
    });
    const initial = controller.activeWorkspace()?.cards;
    const firstModel = initial?.[0];
    const secondModel = initial?.[1];

    await expect(controller.reorderCards([second.id, first.id])).resolves.toBe(true);

    const reordered = controller.activeWorkspace()?.cards;
    expect(reordered?.map((card) => [card.id, card.position])).toEqual([
      [second.id, 0],
      [first.id, 1],
    ]);
    expect(reordered?.[0]).toBe(secondModel);
    expect(reordered?.[1]).toBe(firstModel);
  });

  // Spec FR-2 and AC-2: edits update content only and deletes remove the scoped card.
  it("updates and deletes cards without replacing their source anchors", async () => {
    const original = {
      id: "card",
      workspace_id: "A",
      content: "Original",
      position: 0,
      source_session_id: "session",
      source_message_id: "message",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const updateCard = vi.fn(async () => ({
      ...original,
      content: "Rewritten",
      updated_at: "2026-01-02T00:00:00Z",
    }));
    const deleteCard = vi.fn(async () => undefined);
    const getCardSource = vi.fn(async () => ({
      session: sessionDetail([
        {
          id: "message",
          sequence: 1,
          role: "assistant" as const,
          parts: [{ type: "text" as const, text: "Source" }],
          references: [],
          created_at: "2026-01-01T00:00:00Z",
          turn_id: null,
          turn_status: null,
        },
      ]),
      target_message_id: "message",
    }));
    const controller = await loadedController({
      listCards: async () => [original],
      updateCard,
      deleteCard,
      getCardSource,
    });

    await expect(controller.updateCard("card", " Rewritten ")).resolves.toBe(true);
    expect(updateCard).toHaveBeenCalledWith("A", "card", "Rewritten");
    expect(controller.activeWorkspace()?.cards[0]).toMatchObject({
      content: "Rewritten",
      sourceSessionId: "session",
      sourceMessageId: "message",
    });

    await expect(controller.openCardSource("card")).resolves.toBe("message");
    expect(getCardSource).toHaveBeenCalledWith("A", "card");

    await expect(controller.deleteCard("card")).resolves.toBe(true);
    expect(deleteCard).toHaveBeenCalledWith("A", "card");
    expect(controller.activeWorkspace()?.cards).toEqual([]);
  });

  // Spec FR-3 and AC-3: source navigation inserts an unlisted session and loads the target.
  it("opens a card source session window that is absent from the current session page", async () => {
    const targetMessageId = "00000000-0000-4000-8000-000000000030";
    const card = {
      id: "card",
      workspace_id: "A",
      content: "Source card",
      position: 0,
      source_session_id: "archived-session",
      source_message_id: targetMessageId,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const getCardSource = vi.fn(async () => ({
      session: {
        ...sessionDetail([
          {
            id: targetMessageId,
            sequence: 30,
            role: "user" as const,
            parts: [{ type: "text" as const, text: "Old source" }],
            references: [],
            created_at: "2026-01-01T00:00:00Z",
            turn_id: null,
            turn_status: null,
          },
        ]),
        id: "archived-session",
      },
      target_message_id: targetMessageId,
    }));
    const controller = await loadedController({ listCards: async () => [card], getCardSource });

    await expect(controller.openCardSource("card")).resolves.toBe(targetMessageId);

    expect(getCardSource).toHaveBeenCalledWith("A", "card");
    expect(controller.activeSession()).toMatchObject({
      id: "archived-session",
      messages: [expect.objectContaining({ id: targetMessageId })],
    });
    expect(controller.activeWorkspace()?.sessions.map((session) => session.id)).toContain(
      "archived-session",
    );
  });

  // Spec 2.2 and AC-3: unavailable sources remain readable and expose one UI state.
  it("marks a card source unavailable without removing its content", async () => {
    const card = {
      id: "card",
      workspace_id: "A",
      content: "Still readable",
      position: 0,
      source_session_id: "session",
      source_message_id: "message",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const getCardSource = vi.fn(async () => {
      throw Object.assign(new Error("Card source unavailable"), {
        status: 404,
        code: "CARD_SOURCE_UNAVAILABLE",
      });
    });
    const controller = await loadedController({
      listCards: async () => [card],
      getCardSource,
    });

    await expect(controller.openCardSource("card")).resolves.toBeNull();
    expect(controller.activeWorkspace()?.cards[0]).toMatchObject({
      content: "Still readable",
      sourceStatus: "unavailable",
    });
  });

  // Spec FR-3: a source response from a prior workspace cannot replace current state.
  it("discards a stale card source after switching workspaces", async () => {
    let resolveSource:
      | ((source: import("@/shared/contracts").WorkspaceCardSource) => void)
      | undefined;
    const getCardSource = vi.fn(
      () =>
        new Promise<import("@/shared/contracts").WorkspaceCardSource>((resolve) => {
          resolveSource = resolve;
        }),
    );
    const card = {
      id: "card",
      workspace_id: "A",
      content: "Source card",
      position: 0,
      source_session_id: "session",
      source_message_id: "message",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const controller = await loadedController({
      listCards: async (workspaceId) => (workspaceId === "A" ? [card] : []),
      getCardSource,
    });

    const opening = controller.openCardSource("card");
    await controller.selectWorkspace("B");
    resolveSource?.({
      session: { ...sessionDetail(), id: "stale-session" },
      target_message_id: "stale-message",
    });

    await expect(opening).resolves.toBeNull();
    expect(controller.state.activeWorkspaceId).toBe("B");
    expect(controller.activeWorkspace()?.sessions.map((session) => session.id)).not.toContain(
      "stale-session",
    );
  });

  // Spec FR-3: a later explicit Session choice wins over an in-flight source request.
  it("discards a card source after selecting another session", async () => {
    let resolveSource:
      | ((source: import("@/shared/contracts").WorkspaceCardSource) => void)
      | undefined;
    const card = {
      id: "card",
      workspace_id: "A",
      content: "Source card",
      position: 0,
      source_session_id: "source-session",
      source_message_id: "source-message",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const summary = (id: string) => {
      const { messages: _messages, ...detail } = sessionDetail();
      return { ...detail, id };
    };
    const controller = await loadedController({
      listSessions: async () => ({
        items: [summary("session"), summary("other-session")],
        next_cursor: null,
      }),
      fetchSession: async (id) => ({ ...sessionDetail(), id }),
      listCards: async () => [card],
      getCardSource: () =>
        new Promise((resolve) => {
          resolveSource = resolve;
        }),
    });

    const opening = controller.openCardSource("card");
    await controller.selectSession("other-session");
    resolveSource?.({
      session: {
        ...sessionDetail([
          {
            id: "source-message",
            sequence: 1,
            role: "assistant",
            parts: [{ type: "text", text: "Source" }],
            references: [],
            created_at: "2026-01-01T00:00:00Z",
            turn_id: null,
            turn_status: null,
          },
        ]),
        id: "source-session",
      },
      target_message_id: "source-message",
    });

    await expect(opening).resolves.toBeNull();
    expect(controller.activeSession()?.id).toBe("other-session");
  });

  // Spec FR-3: the newest Card source navigation wins when responses arrive out of order.
  it("discards an older card source response", async () => {
    type Source = import("@/shared/contracts").WorkspaceCardSource;
    const resolvers = new Map<string, (source: Source) => void>();
    const card = (id: string) => ({
      id,
      workspace_id: "A",
      content: id,
      position: id === "first" ? 0 : 1,
      source_session_id: `${id}-session`,
      source_message_id: `${id}-message`,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    });
    const source = (id: string): Source => ({
      session: {
        ...sessionDetail([
          {
            id: `${id}-message`,
            sequence: 1,
            role: "assistant",
            parts: [{ type: "text", text: id }],
            references: [],
            created_at: "2026-01-01T00:00:00Z",
            turn_id: null,
            turn_status: null,
          },
        ]),
        id: `${id}-session`,
      },
      target_message_id: `${id}-message`,
    });
    const controller = await loadedController({
      listCards: async () => [card("first"), card("second")],
      getCardSource: (_workspaceId, id) =>
        new Promise((resolve) => {
          resolvers.set(id, resolve);
        }),
    });

    const first = controller.openCardSource("first");
    const second = controller.openCardSource("second");
    resolvers.get("second")?.(source("second"));
    await expect(second).resolves.toBe("second-message");
    resolvers.get("first")?.(source("first"));

    await expect(first).resolves.toBeNull();
    expect(controller.activeSession()?.id).toBe("second-session");
  });
});
