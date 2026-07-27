import { describe, expect, it, vi } from "vitest";
import type { DocumentResponse, KnowledgeCatalog, SessionDetail } from "@/shared/contracts";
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
const cardContract = (overrides: Partial<import("@/shared/contracts").WorkspaceCard> = {}) => ({
  id: "card-1",
  workspace_id: "A",
  content: "Insight",
  position: 0,
  ...contractTimestamps,
  ...overrides,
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
    reorderCards: async () => [],
    streamChat: async () => undefined,
    uploadKnowledgeFile: async () => {
      throw new Error("unused");
    },
    getKnowledgeFileStatus: async () => {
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

  it("creates and activates a blank session when a writable workspace has none", async () => {
    const requests: Array<{
      workspace_id: string;
      title?: string;
      workflow_id?: "blank" | "quiz" | "cheatsheet" | "crash-course";
    }> = [];
    const controller = createWorkspaceController(
      undefined,
      client({
        bootstrapSession: async (workspaceId) => {
          requests.push({ workspace_id: workspaceId, title: "新对话", workflow_id: "blank" });
          return {
            id: "blank-10001",
            workspace_id: workspaceId,
            title: "新对话",
            workflow_id: "blank",
            message_count: 0,
            active_turn: null,
            messages: { items: [], next_cursor: null },
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          };
        },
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
      }),
    );
    await controller.initializeSessions();
    expect(requests).toEqual([{ workspace_id: "10001", title: "新对话", workflow_id: "blank" }]);
    expect(controller.activeWorkspace()).toMatchObject({
      sessionStatus: "idle",
      activeSessionId: "blank-10001",
    });
    expect(controller.activeSession()).toMatchObject({
      id: "blank-10001",
      title: "新对话",
      messages: [],
    });
  });

  it("bootstraps a personal session for a viewer with workspace membership", async () => {
    let bootstrapCalls = 0;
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
        }),
        bootstrapSession: async (workspaceId) => {
          bootstrapCalls += 1;
          return {
            ...sessionDetail(),
            id: "viewer-session",
            workspace_id: workspaceId,
            title: "新对话",
          };
        },
      }),
    );
    await controller.initializeSessions();
    expect(bootstrapCalls).toBe(1);
    expect(controller.activeWorkspace()).toMatchObject({
      activeSessionId: "viewer-session",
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
      forkSession: async () => ({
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

    await expect(controller.forkSession("session")).resolves.toBe("fork");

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
                  ["doc-A", "section", JSON.stringify(["markdown", null, 2]), 0, 5],
                ]),
                ordinal: 1,
                referenceIds: ["reference-one"],
                snapshot: { text: "First", raw: "First" },
                spans: [
                  {
                    documentId: "doc-A",
                    sectionId: "section",
                    chunkId: "chunk-one",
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
                  ["doc-A", "section", JSON.stringify(["markdown", null, 2]), 6, 12],
                ]),
                ordinal: 2,
                referenceIds: ["reference-two"],
                snapshot: { text: "Second", raw: "Second" },
                spans: [
                  {
                    documentId: "doc-A",
                    sectionId: "section",
                    chunkId: "chunk-two",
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
      },
    });
  });
  it("loads and caches only the previous attempt after current exact verification fails", async () => {
    const fetchDocument = vi.fn(async (_workspace: string, id: string, attempt?: number) => ({
      id,
      name: id,
      parseAttempt: attempt ?? 2,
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
    expect(controller.state.activeReference?.documentView).toBe("historical");
    expect(
      controller.activateReference("assistant", controller.state.activeReference!.citation),
    ).toBe(true);
    expect(fetchDocument.mock.calls.filter((call) => call[2] === 1)).toHaveLength(1);
  });

  it("opens legacy referenced files for preview without changing retrieval selection", async () => {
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
                id: "reference",
                ordinal: 1,
                document_id: "doc-A",
                section_id: "section",
                evidence: { start: 0, end: 5, text: "Claim" },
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
  it("validates, renames, and deletes sessions through the controller boundary", async () => {
    const renameSession = vi.fn(async (_id: string, title: string) => ({
      ...sessionDetail(),
      title,
    }));
    const deleteSession = vi.fn(async () => undefined);
    const controller = await loadedController({ renameSession, deleteSession });

    await expect(controller.renameSession("session", " ")).resolves.toBe("empty-name");
    await expect(controller.renameSession("session", "x".repeat(81))).resolves.toBe(
      "name-too-long",
    );
    await expect(controller.renameSession("session", " Renamed ")).resolves.toBe("renamed");
    expect(renameSession).toHaveBeenCalledWith("session", "Renamed");
    expect(controller.activeSession()?.title).toBe("Renamed");
    await expect(controller.deleteSession("missing")).resolves.toBe(false);
    await expect(controller.deleteSession("session")).resolves.toBe(true);
    expect(deleteSession).toHaveBeenCalledWith("session");
  });

  it("returns not-found when renaming fails and false when deletion fails", async () => {
    const controller = await loadedController({
      renameSession: async () => {
        throw new Error("gone");
      },
      deleteSession: async () => {
        throw new Error("busy");
      },
    });

    await expect(controller.renameSession("session", "Renamed")).resolves.toBe("not-found");
    await expect(controller.deleteSession("session")).resolves.toBe(false);
  });

  it("creates and reorders cards while rejecting foreign or empty results", async () => {
    const createCard = vi.fn(async (_workspaceId: string, content: string) =>
      cardContract({ content }),
    );
    const reorderCards = vi.fn(async () => [cardContract()]);
    const controller = await loadedController({ createCard, reorderCards });

    await expect(controller.createCardFromSelection(" ")).resolves.toBeNull();
    await expect(controller.createCardFromSelection(" Insight ")).resolves.toBe("card-1");
    expect(createCard).toHaveBeenCalledWith("A", "Insight");
    await expect(controller.reorderCards(["card-1"])).resolves.toBe(true);
    expect(controller.activeWorkspace()?.cards).toEqual([
      { id: "card-1", workspaceId: "A", content: "Insight", position: 0 },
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

    await expect(controller.createCardFromSelection("Foreign")).resolves.toBeNull();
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

describe("knowledge-base uploads", () => {
  const status = (id: string, parseStatus: "processing" | "completed" = "processing") => ({
    id,
    knowledgeBaseId: "kb-A",
    name: `${id}.txt`,
    fileType: "Text",
    sizeBytes: 1,
    parseStatus,
    enableStatus: "disabled",
    errorMessage: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    processedAt: null,
  });

  it("starts every selected file concurrently and isolates upload errors", async () => {
    const upload = vi.fn((_: string, __: string, file: File) =>
      file.name === "bad.txt"
        ? Promise.reject(new Error("conflict"))
        : Promise.resolve(status("doc-good")),
    );
    const controller = await loadedController({
      uploadKnowledgeFile: upload,
      getKnowledgeFileStatus: async () => status("doc-good", "completed"),
    });
    await controller.uploadFiles("kb-A", [
      new File(["bad"], "bad.txt"),
      new File(["ok"], "ok.txt"),
    ]);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(controller.activeWorkspace()?.uploads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "bad.txt",
          uploadState: "failed",
          errorMessage: "conflict",
        }),
        expect.objectContaining({
          name: "ok.txt",
          uploadState: "uploaded",
          knowledgeId: "doc-good",
        }),
      ]),
    );
    controller.dispose();
  });
  it("places later upload batches first while preserving each selected-file order", async () => {
    const controller = await loadedController({
      uploadKnowledgeFile: async (_workspaceId, _knowledgeBaseId, file) =>
        status(`doc-${file.name}`, "completed"),
    });

    await controller.uploadFiles("kb-A", [
      new File(["first"], "first.txt"),
      new File(["second"], "second.txt"),
    ]);
    await controller.uploadFiles("kb-A", [
      new File(["third"], "third.txt"),
      new File(["fourth"], "fourth.txt"),
    ]);

    expect(controller.activeWorkspace()?.uploads.map((upload) => upload.name)).toEqual([
      "third.txt",
      "fourth.txt",
      "first.txt",
      "second.txt",
    ]);
    controller.dispose();
  });
  it("waits two seconds between status checks and stops at a terminal status", async () => {
    vi.useFakeTimers();
    try {
      const getStatus = vi.fn(async () => status("doc-poll", "completed"));
      const controller = await loadedController({
        uploadKnowledgeFile: async () => status("doc-poll"),
        getKnowledgeFileStatus: getStatus,
      });
      await controller.uploadFiles("kb-A", [new File(["poll"], "poll.txt")]);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(getStatus).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(getStatus).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(getStatus).toHaveBeenCalledTimes(1);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies stage metadata while retaining a known stage when a response omits it", async () => {
    vi.useFakeTimers();
    try {
      const getStatus = vi
        .fn()
        .mockResolvedValueOnce({
          ...status("doc-stage"),
          currentAttempt: 2,
          currentStage: "embedding",
          trace: {
            knowledgeId: "doc-stage",
            attempt: 2,
            spanId: "root",
            name: "parse",
            kind: "root",
            status: "running",
            children: [],
          },
        })
        .mockResolvedValueOnce(status("doc-stage", "completed"));
      const controller = await loadedController({
        uploadKnowledgeFile: async () => status("doc-stage"),
        getKnowledgeFileStatus: getStatus,
      });

      await controller.uploadFiles("kb-A", [new File(["stage"], "stage.txt")]);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(controller.activeWorkspace()?.uploads[0]).toMatchObject({
        currentAttempt: 2,
        currentStage: "embedding",
      });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(controller.activeWorkspace()?.uploads[0]).toMatchObject({
        currentAttempt: 2,
        currentStage: "embedding",
      });
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
  it("refreshes the catalog after an upload is already completed", async () => {
    const initial = catalog("A");
    const restored = {
      ...initial.files[0]!,
      id: "doc-x",
      name: "restored.txt",
      knowledgeBaseId: "kb-A",
      enableStatus: "enabled" as const,
    };
    const listDocuments = vi
      .fn(async () => initial)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ knowledgeBases: initial.knowledgeBases, files: [restored] });
    const controller = await loadedController({
      listDocuments,
      uploadKnowledgeFile: async () => ({ ...status("doc-x", "completed"), name: "restored.txt" }),
    });

    await controller.uploadFiles("kb-A", [new File(["restored"], "restored.txt")]);

    expect(listDocuments).toHaveBeenCalledTimes(2);
    expect(controller.activeWorkspace()?.files).toEqual([
      expect.objectContaining({
        id: "doc-x",
        backendDocumentId: "doc-x",
        knowledgeBaseId: "kb-A",
        status: "ready",
        parseStatus: "completed",
        enableStatus: "enabled",
        retrievalSelected: true,
      }),
    ]);
    expect(controller.activeWorkspace()?.uploads).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ knowledgeId: "doc-x" })]),
    );
  });

  it("does not refresh the catalog for a non-terminal upload response", async () => {
    const listDocuments = vi.fn(async () => catalog("A"));
    const controller = await loadedController({
      listDocuments,
      uploadKnowledgeFile: async () => status("doc-pending"),
    });

    await controller.uploadFiles("kb-A", [new File(["pending"], "pending.txt")]);

    expect(listDocuments).toHaveBeenCalledTimes(1);
    expect(controller.activeWorkspace()?.uploads[0]).toMatchObject({
      knowledgeId: "doc-pending",
      pollState: "polling",
    });
    controller.dispose();
  });

  it("refreshes the catalog once when polling reaches completed", async () => {
    vi.useFakeTimers();
    try {
      const initial = catalog("A");
      const listDocuments = vi
        .fn(async () => initial)
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce({
          knowledgeBases: initial.knowledgeBases,
          files: [{ ...initial.files[0]!, id: "doc-polled", knowledgeBaseId: "kb-A" }],
        });
      const controller = await loadedController({
        listDocuments,
        uploadKnowledgeFile: async () => status("doc-polled"),
        getKnowledgeFileStatus: async () => status("doc-polled", "completed"),
      });
      await controller.uploadFiles("kb-A", [new File(["poll"], "poll.txt")]);

      await vi.advanceTimersByTimeAsync(2_000);

      expect(listDocuments).toHaveBeenCalledTimes(2);
      expect(controller.activeWorkspace()?.files[0]?.id).toBe("doc-polled");
      expect(controller.activeWorkspace()?.uploads).toHaveLength(0);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes the catalog once when a retried status check reaches completed", async () => {
    const initial = catalog("A");
    const listDocuments = vi
      .fn(async () => initial)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({
        knowledgeBases: initial.knowledgeBases,
        files: [{ ...initial.files[0]!, id: "doc-retry", knowledgeBaseId: "kb-A" }],
      });
    const controller = await loadedController({
      listDocuments,
      uploadKnowledgeFile: async () => status("doc-retry"),
      getKnowledgeFileStatus: async () => status("doc-retry", "completed"),
    });
    await controller.uploadFiles("kb-A", [new File(["retry"], "retry.txt")]);
    const localId = controller.activeWorkspace()?.uploads[0]?.localId;
    if (!localId) throw new Error("Expected an upload to retry");

    await expect(controller.retryUploadStatus(localId)).resolves.toBe(true);

    expect(listDocuments).toHaveBeenCalledTimes(2);
    expect(controller.activeWorkspace()?.files[0]?.id).toBe("doc-retry");
    expect(controller.activeWorkspace()?.uploads).toHaveLength(0);
  });
});
