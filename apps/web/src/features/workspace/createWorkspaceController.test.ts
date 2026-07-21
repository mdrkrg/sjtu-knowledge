import { afterEach, describe, expect, it } from "vitest";
import type { ChatResponse, DocumentResponse, SessionDetail } from "./api";
import {
  createWorkspaceController,
  type WorkspaceApiClient,
  type WorkspaceController,
} from "./createWorkspaceController";
import { createMockWorkspaceState } from "./mock-data";
import type { WorkspaceState } from "./model";
import type { WorkspaceGateway } from "./tenantGateway";

const controllers: WorkspaceController[] = [];
const document: DocumentResponse = {
  id: "zookeeper",
  name: "ZooKeeper",
  sections: [
    {
      id: "zookeeper-abstract",
      heading: "Abstract",
      level: 2,
      markdown: "## Abstract\nZooKeeper coordinates systems.",
    },
  ],
};
const response: ChatResponse = {
  id: "answer",
  role: "assistant",
  references: [
    {
      id: "ref-1",
      ordinal: 1,
      document_id: "zookeeper",
      section_id: "zookeeper-abstract",
      evidence: { start: 12, end: 42, text: "ZooKeeper coordinates systems." },
    },
  ],
  parts: [
    { type: "text", text: "Answer: " },
    { type: "claim", text: "ZooKeeper coordinates systems.", reference_ids: ["ref-1"] },
  ],
};
const detail: SessionDetail = {
  id: "session-1",
  workspace_id: "workspace-1",
  title: "ZooKeeper",
  workflow_id: "blank",
  created_at: "now",
  updated_at: "now",
  message_count: 0,
  messages: [],
};
const workspaceRecord = {
  id: "workspace-1",
  name: "SE2303-01 软件工程",
  description: "课程资料",
  status: "active" as const,
  created_at: "now",
  updated_at: "now",
  organizationId: "org-workspace-1",
  myRole: "owner" as const,
  defaultKnowledgeBaseId: "kb-workspace-1",
};

function createGateway(overrides: Partial<WorkspaceGateway> = {}): WorkspaceGateway {
  return {
    list: async () => [workspaceRecord],
    create: async ({ name, description = "" }) => ({
      ...workspaceRecord,
      id: "workspace-2",
      name,
      description,
      organizationId: "org-workspace-2",
      defaultKnowledgeBaseId: "kb-workspace-2",
    }),
    update: async (id, input) => ({
      ...workspaceRecord,
      id,
      name: input.name ?? workspaceRecord.name,
      description: input.description ?? workspaceRecord.description,
    }),
    delete: async () => undefined,
    members: async () => [],
    searchUsers: async () => [],
    grant: async () => undefined,
    updateAccess: async () => undefined,
    remove: async () => undefined,
    ...overrides,
  };
}

function createController(
  overrides: Partial<WorkspaceApiClient> = {},
  configure?: (seed: WorkspaceState) => void,
) {
  const client: WorkspaceApiClient = {
    fetchDocument: async () => document,
    listDocuments: async () => ({ knowledgeBases: [], files: [] }),
    listSessions: async () => [{ ...detail }],
    createSession: async () => detail,
    fetchSession: async () => detail,
    renameSession: async () => ({ ...detail }),
    deleteSession: async () => undefined,
    streamChat: async (_sessionId, _request, handlers) => {
      handlers.start({ message_id: "m" });
      handlers.title({ title: "ZooKeeper 协调机制" });
      handlers.delta({ text: "Answer: " });
      handlers.complete(response);
    },
    ...overrides,
  };
  const seed = createMockWorkspaceState();
  seed.workspaces[0].files = [
    {
      id: "file-zookeeper",
      backendDocumentId: "zookeeper",
      name: "ZooKeeper",
      kind: "Markdown",
      sizeBytes: 1,
      category: "",
      path: "local://zookeeper",
      tags: [],
      status: "ready",
      statusDetail: "completed · enabled",
      knowledgeBaseId: "kb-workspace-1",
    },
  ];
  seed.workspaces[0].sessions = [
    {
      id: detail.id,
      workspaceId: "workspace-1",
      title: detail.title,
      workflowId: "blank",
      messages: [],
      draft: "",
      responseStatus: "idle",
      responseError: null,
    },
  ];
  seed.workspaces[0].activeSessionId = detail.id;
  seed.workspaces[0].sessionStatus = "idle";
  configure?.(seed);
  const controller = createWorkspaceController(seed, client, createGateway());
  controllers.push(controller);
  return controller;
}

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
});

describe("createWorkspaceController", () => {
  it("does not create a backend session until client bootstrap runs", async () => {
    let created = 0;
    const controller = createWorkspaceController(
      createMockWorkspaceState(),
      {
        fetchDocument: async () => document,
        listSessions: async () => [],
        createSession: async () => {
          created += 1;
          return detail;
        },
      },
      createGateway(),
    );
    controllers.push(controller);

    expect(created).toBe(0);
    await controller.initializeSessions();

    expect(created).toBe(1);
    expect(controller.activeSession()?.id).toBe(detail.id);
    expect(controller.activeWorkspace()?.sessionStatus).toBe("idle");
  });
  it("installs configured catalog files into every workspace and removes stale references", async () => {
    const controller = createController({
      listDocuments: async () => ({
        knowledgeBases: [
          { id: "kb", name: "Server files" },
          { id: "kb-empty", name: "Empty" },
        ],
        files: [
          {
            id: "knowledge-1",
            name: "Server file",
            fileType: "PDF",
            sizeBytes: 42,
            knowledgeBaseId: "kb",
            parseStatus: "completed",
            enableStatus: "enabled",
            filePath: "s3://server",
          },
        ],
      }),
    });
    await controller.refreshFiles();
    await controller.initializeSessions();
    const active = controller.activeWorkspace();
    expect(active?.knowledgeBases).toEqual([
      { id: "kb", name: "Server files" },
      { id: "kb-empty", name: "Empty" },
    ]);
    expect(active?.files).toMatchObject([
      {
        id: "knowledge-1",
        backendDocumentId: "knowledge-1",
        knowledgeBaseId: "kb",
        status: "ready",
      },
    ]);
    expect(active?.fileStatus).toBe("idle");
  });
  it("routes workspace CRUD through the tenant gateway and preserves collaboration metadata", async () => {
    const calls: string[] = [];
    const gateway = createGateway({
      create: async (input) => {
        calls.push(`create:${input.name}`);
        return { ...workspaceRecord, id: "workspace-2", name: input.name };
      },
      update: async (id, input) => {
        calls.push(`update:${id}:${input.name}`);
        return { ...workspaceRecord, id, name: input.name ?? workspaceRecord.name };
      },
      delete: async (id) => {
        calls.push(`delete:${id}`);
      },
    });
    const controller = createWorkspaceController(
      createMockWorkspaceState(),
      { fetchDocument: async () => document },
      gateway,
    );
    controllers.push(controller);

    await expect(controller.createWorkspace("Research")).resolves.toEqual({
      status: "created",
      id: "workspace-2",
    });
    expect(controller.activeWorkspace()).toMatchObject({
      id: "workspace-2",
      organizationId: "org-workspace-1",
      myRole: "owner",
      defaultKnowledgeBaseId: "kb-workspace-1",
    });
    await expect(controller.renameWorkspace("workspace-2", "Renamed")).resolves.toBe("renamed");
    await expect(controller.deleteWorkspace("workspace-2")).resolves.toBe("deleted");
    expect(calls).toEqual(["create:Research", "update:workspace-2:Renamed", "delete:workspace-2"]);
  });
  it("coalesces document loads and stores full sections", async () => {
    let calls = 0;
    const controller = createController({
      fetchDocument: async () => {
        calls += 1;
        return document;
      },
    });
    await expect(
      Promise.all([
        controller.loadDocument("file-zookeeper"),
        controller.loadDocument("file-zookeeper"),
      ]),
    ).resolves.toEqual([true, true]);
    expect(calls).toBe(1);
    expect(controller.activeWorkspace()?.files[0].document?.sections).toEqual(document.sections);
  });
  it("replaces loading status with failure after a document request rejects", async () => {
    let rejectDocument: (reason?: unknown) => void = () => undefined;
    const controller = createController({
      fetchDocument: () =>
        new Promise<DocumentResponse>((_resolve, reject) => {
          rejectDocument = reject;
        }),
    });

    const selection = controller.selectFile("file-zookeeper");
    expect(controller.documentStatus("file-zookeeper")).toBe("loading");
    rejectDocument(new Error("document unavailable"));

    await expect(selection).resolves.toBe(false);
    expect(controller.documentStatus("file-zookeeper")).toBe("failed");
    expect(controller.activeWorkspace()?.files[0].documentLoadStatus).toBe("failed");
  });

  it("streams progressive text and replaces it with cited completion", async () => {
    let request: unknown;
    const controller = createController({
      streamChat: async (_session, value, handlers) => {
        request = value;
        handlers.start({ message_id: "m" });
        handlers.delta({ text: "Answer: " });
        handlers.complete(response);
      },
    });
    controller.setDraft("What is ZooKeeper?");
    await expect(controller.sendMessage()).resolves.toBe(true);
    expect(request).toEqual({ message: "What is ZooKeeper?" });
    expect(controller.activeSession()?.messages.at(-1)?.content).toContainEqual({
      type: "claim",
      text: "ZooKeeper coordinates systems.",
      referenceIds: ["ref-1"],
    });
  });
  it("synchronizes selected files and citation activation", async () => {
    const requested: string[] = [];
    const controller = createController(
      {
        fetchDocument: async (id) => {
          requested.push(id);
          return id === "etcd"
            ? {
                id: "etcd",
                name: "etcd",
                sections: [
                  { id: "etcd-overview", heading: "Overview", level: 2, markdown: "etcd" },
                ],
              }
            : document;
        },
      },
      (seed) => {
        const workspace = seed.workspaces[0];
        workspace.files.push({
          id: "file-etcd",
          backendDocumentId: "etcd",
          name: "etcd",
          kind: "Markdown",
          sizeBytes: 1,
          category: "",
          path: "local://etcd",
          tags: [],
          status: "ready",
          statusDetail: "completed · enabled",
          knowledgeBaseId: "kb-workspace-1",
        });
        workspace.sessions[0].messages = [
          {
            id: "answer",
            role: "assistant",
            content: [{ type: "claim", text: "etcd", referenceIds: ["ref-etcd"] }],
            references: [
              {
                id: "ref-etcd",
                ordinal: 1,
                fileId: "file-etcd",
                sectionId: "etcd-overview",
                evidence: { start: 0, end: 4, text: "etcd" },
              },
            ],
          },
        ];
      },
    );

    expect(controller.activateReference("answer", "ref-etcd")).toBe(true);
    expect(controller.state).toMatchObject({
      selectedFileId: "file-etcd",
      rightPaneView: "evidence",
      activeReference: { messageId: "answer", referenceId: "ref-etcd" },
    });

    controller.setRightPaneView("board");
    await expect(controller.selectFile("file-zookeeper")).resolves.toBe(true);
    expect(controller.state).toMatchObject({
      selectedFileId: "file-zookeeper",
      rightPaneView: "evidence",
      activeReference: null,
    });
    expect(requested).toEqual(["zookeeper"]);

    expect(controller.activateReference("answer", "ref-etcd")).toBe(true);
    expect(controller.state).toMatchObject({
      selectedFileId: "file-etcd",
      rightPaneView: "evidence",
      activeReference: { messageId: "answer", referenceId: "ref-etcd" },
    });

    const prior = {
      selectedFileId: controller.state.selectedFileId,
      rightPaneView: controller.state.rightPaneView,
      activeReference: controller.state.activeReference,
    };
    expect(controller.activateReference("missing", "ref-etcd")).toBe(false);
    expect(controller.activateReference("answer", "missing")).toBe(false);
    expect(controller.state).toMatchObject(prior);
  });

  it("retains the user turn and drops provisional output after a stream error", async () => {
    const controller = createController({
      streamChat: async (_session, _request, handlers) => {
        handlers.error({ code: "provider_error", detail: "Provider failed" });
      },
    });
    controller.setDraft("Question");
    await expect(controller.sendMessage()).resolves.toBe(false);
    expect(controller.activeSession()?.messages.at(-1)?.role).toBe("user");
    expect(controller.activeSession()?.responseError).toBe("Provider failed");
  });
  it("loads cards, forks the requested session, and isolates failures", async () => {
    const fork = { ...detail, id: "fork-1", title: "Fork · ZooKeeper", messages: [response] };
    let forkedId = "";
    const controller = createController({
      listCards: async () => [
        {
          id: "card-1",
          workspace_id: "workspace-1",
          content: "Saved",
          position: 0,
          created_at: "now",
          updated_at: "now",
        },
      ],
      forkSession: async (id) => {
        forkedId = id;
        return fork;
      },
    });
    await expect(controller.loadCards()).resolves.toBe(true);
    await expect(controller.forkSession(detail.id)).resolves.toBe("fork-1");
    expect(forkedId).toBe(detail.id);
    expect(controller.activeSession()?.title).toBe("Fork · ZooKeeper");
    const failed = createController({
      forkSession: async () => {
        throw new Error("fork failed");
      },
    });
    await expect(failed.forkSession(detail.id)).resolves.toBeNull();
    expect(failed.activeSession()?.id).toBe(detail.id);
  });
  it("creates selection cards and rolls back failed optimistic reorders", async () => {
    let orderAtCall: string[] | undefined;
    let created = 0;
    const controller = createController({
      createCard: async (workspaceId, content) => ({
        id: `card-${++created}`,
        workspace_id: workspaceId,
        content,
        position: created - 1,
        created_at: "now",
        updated_at: "now",
      }),
      reorderCards: async (_workspaceId, ids) => {
        orderAtCall = [...ids];
        throw new Error("order failed");
      },
    });
    await expect(controller.createCardFromSelection(" Selected ")).resolves.toBe("card-1");
    expect(controller.state.rightPaneView).toBe("board");
    await expect(controller.createCardFromSelection("Second")).resolves.toBe("card-2");
    await expect(controller.reorderCards(["card-2", "card-1"])).resolves.toBe(false);
    expect(orderAtCall).toEqual(["card-2", "card-1"]);
    expect(controller.activeWorkspace()?.cards.map((card) => card.id)).toEqual([
      "card-1",
      "card-2",
    ]);
    expect(controller.activeWorkspace()?.cardStatus).toBe("error");
  });
  it("loads and mutates collaboration access through the workspace gateway", async () => {
    const gateway: WorkspaceGateway = {
      list: async () => [],
      create: async () => {
        throw new Error("unused");
      },
      update: async () => {
        throw new Error("unused");
      },
      delete: async () => undefined,
      members: async () => [
        {
          id: "member",
          user_id: "mock-user-alice",
          username: "alice",
          email: "alice@example.com",
          avatar: null,
          tenant_id: 20001,
          organization_id: "org-workspace-1",
          role: "viewer",
          joined_at: "now",
        },
      ],
      searchUsers: async () => [
        {
          id: "mock-user-alice",
          username: "alice",
          email: "alice@example.com",
          avatar: null,
          tenant_id: 20001,
        },
      ],
      grant: async () => undefined,
      updateAccess: async () => undefined,
      remove: async () => undefined,
    };
    const controller = createWorkspaceController(
      createMockWorkspaceState(),
      { fetchDocument: async () => document },
      gateway,
    );
    controllers.push(controller);
    await expect(controller.loadWorkspaceMembers()).resolves.toBe(true);
    await expect(controller.searchWorkspaceUsers("alice")).resolves.toHaveLength(1);
    await expect(controller.grantWorkspaceAccess("mock-user-alice", "editor")).resolves.toBe(true);
    expect(controller.canManageWorkspace()).toBe(true);
    expect(controller.canWriteWorkspace()).toBe(true);
  });
  it("blocks every workspace mutation for viewers while retaining read access", async () => {
    let writes = 0;
    const seed = createMockWorkspaceState();
    seed.workspaces[0].myRole = "viewer";
    seed.workspaces[0].sessions = [
      {
        id: detail.id,
        workspaceId: "workspace-1",
        title: detail.title,
        workflowId: "blank",
        messages: [],
        draft: "Question",
        responseStatus: "idle",
        responseError: null,
      },
    ];
    seed.workspaces[0].activeSessionId = detail.id;
    seed.workspaces[0].sessionStatus = "idle";
    seed.workspaces[0].cards = [
      { id: "card-1", workspaceId: "workspace-1", content: "A", position: 0 },
      { id: "card-2", workspaceId: "workspace-1", content: "B", position: 1 },
    ];
    const write = async () => {
      writes += 1;
      return detail;
    };
    const controller = createWorkspaceController(
      seed,
      {
        fetchDocument: async () => document,
        createSession: write,
        forkSession: write,
        createCard: async () => {
          writes += 1;
          return {
            id: "card-3",
            workspace_id: "workspace-1",
            content: "C",
            position: 2,
            created_at: "now",
            updated_at: "now",
          };
        },
        reorderCards: async () => {
          writes += 1;
          return [];
        },
        renameSession: async () => {
          writes += 1;
          return detail;
        },
        deleteSession: async () => {
          writes += 1;
        },
        streamChat: async () => {
          writes += 1;
        },
      },
      createGateway(),
    );
    controllers.push(controller);

    expect(controller.selectSession(detail.id)).toBeInstanceOf(Promise);
    await expect(controller.createSession("blank")).resolves.toBeNull();
    await expect(controller.forkSession(detail.id)).resolves.toBeNull();
    await expect(controller.createCardFromSelection("card")).resolves.toBeNull();
    await expect(controller.reorderCards(["card-2", "card-1"])).resolves.toBe(false);
    await expect(controller.renameSession(detail.id, "renamed")).resolves.toBe("not-found");
    await expect(controller.deleteSession(detail.id)).resolves.toBe(false);
    await expect(controller.sendMessage()).resolves.toBe(false);
    expect(controller.addUploads([new File(["x"], "notes.md")]).accepted).toEqual([]);
    expect(controller.removeUpload("missing")).toBe(false);
    expect(controller.updateUploadMetadata("missing", { title: "x" })).toBe(false);
    expect(controller.approveUpload("missing")).toBeNull();
    expect(controller.retryFile("file-zookeeper")).toBe(false);
    expect(controller.canWriteWorkspace()).toBe(false);
    expect(writes).toBe(0);
  });

  it("allows editors to mutate workspace contents without tenant administration", async () => {
    const seed = createMockWorkspaceState();
    seed.workspaces[0].myRole = "editor";
    seed.workspaces[0].sessions = [];
    seed.workspaces[0].activeSessionId = null;
    seed.workspaces[0].sessionStatus = "idle";
    const controller = createWorkspaceController(
      seed,
      { fetchDocument: async () => document, createSession: async () => detail },
      createGateway(),
    );
    controllers.push(controller);

    await expect(controller.createSession("blank")).resolves.toBe(detail.id);
    expect(controller.canWriteWorkspace()).toBe(true);
    expect(controller.canManageWorkspace()).toBe(false);
    await expect(controller.renameWorkspace("workspace-1", "Denied")).resolves.toBe("not-found");
  });
  it("removes the provisional answer when the stream returns no completion", async () => {
    const controller = createController({ streamChat: async () => undefined });
    controller.setDraft("What is ZooKeeper?");
    await expect(controller.sendMessage()).resolves.toBe(false);
    const session = controller.state.workspaces[0]?.sessions[0];
    expect(session?.messages.map((message) => message.role)).toEqual(["user"]);
    expect(session?.responseStatus).toBe("idle");
    expect(session?.responseError).toBe("回答数据无效，请重试。");
  });
});
