import { createMemo } from "solid-js";
import { createStore } from "solid-js/store";
import type { KnowledgeCatalog, WorkspaceBootstrap, WorkspaceRecord } from "@/shared/contracts";
import type {
  DocumentResponse,
  SessionDetail,
  SessionSummary,
  StreamHandlers,
  WorkspaceCard as WorkspaceCardContract,
} from "./api";
import * as backend from "./api";
import type {
  FileId,
  RightPaneView,
  Session,
  SessionId,
  SidebarView,
  UploadId,
  UploadMetadataPatch,
  WorkflowId,
  Workspace,
  WorkspaceId,
  WorkspaceState,
} from "./model";

export interface WorkspaceApiClient {
  fetchWorkspaceBootstrap(): Promise<WorkspaceBootstrap>;
  switchWorkspace(workspaceId: string): Promise<WorkspaceRecord>;
  fetchDocument(workspaceId: string, documentId: string): Promise<DocumentResponse>;
  listDocuments(workspaceId: string): Promise<KnowledgeCatalog>;
  listSessions(workspaceId: string): Promise<SessionSummary[]>;
  createSession(request: {
    workspace_id: string;
    title?: string;
    workflow_id?: WorkflowId;
  }): Promise<SessionDetail>;
  forkSession(sessionId: string): Promise<SessionDetail>;
  fetchSession(sessionId: string): Promise<SessionDetail>;
  renameSession(sessionId: string, title: string): Promise<SessionSummary>;
  deleteSession(sessionId: string): Promise<void>;
  listCards(workspaceId: string): Promise<WorkspaceCardContract[]>;
  createCard(workspaceId: string, content: string): Promise<WorkspaceCardContract>;
  reorderCards(workspaceId: string, cardIds: string[]): Promise<WorkspaceCardContract[]>;
  streamChat(
    sessionId: string,
    request: { message: string },
    handlers: StreamHandlers,
    signal?: AbortSignal,
  ): Promise<void>;
}
export interface WorkspaceController {
  readonly state: WorkspaceState;
  readonly activeWorkspace: () => Workspace | undefined;
  readonly activeSession: () => Workspace["sessions"][number] | undefined;
  initializeSessions(): Promise<void>;
  selectWorkspace(id: WorkspaceId): Promise<boolean>;
  refreshFiles(): Promise<boolean>;
  loadCards(workspaceId?: WorkspaceId): Promise<boolean>;
  selectSession(id: SessionId): Promise<boolean>;
  createSession(workflowId: WorkflowId): Promise<SessionId | null>;
  forkSession(id: SessionId): Promise<SessionId | null>;
  renameSession(
    id: SessionId,
    title: string,
  ): Promise<"renamed" | "empty-name" | "name-too-long" | "not-found">;
  deleteSession(id: SessionId): Promise<boolean>;
  createCardFromSelection(content: string): Promise<string | null>;
  reorderCards(cardIds: string[]): Promise<boolean>;
  setSidebarView(view: SidebarView): void;
  setRightPaneView(view: RightPaneView): void;
  setDraft(text: string): void;
  selectFile(fileId: FileId): Promise<boolean>;
  loadDocument(fileId: FileId): Promise<boolean>;
  documentStatus(fileId: FileId): "idle" | "loading" | "loaded" | "failed";
  sendMessage(): Promise<boolean>;
  activateReference(messageId: string, referenceId: string): boolean;
  clearActiveReference(): void;
  addUploads(files: readonly File[]): {
    accepted: UploadId[];
    rejected: { name: string; reason: "unsupported-type" | "duplicate" }[];
  };
  removeUpload(id: UploadId): boolean;
  updateUploadMetadata(id: UploadId, patch: UploadMetadataPatch): boolean;
  approveUpload(id: UploadId): FileId | null;
  retryFile(fileId: FileId): boolean;
  syncWorkspace(): boolean;
  canManageWorkspace(): boolean;
  canWriteWorkspace(): boolean;
  dispose(): void;
}
const labels: Record<WorkflowId, string> = {
  blank: "新对话",
  quiz: "Quiz 生成",
  cheatsheet: "Cheatsheet",
  "crash-course": "速通计划",
};
const emptyWorkspace = (record: WorkspaceRecord): Workspace => ({
  ...record,
  files: [],
  knowledgeBases: [],
  fileStatus: "loading",
  fileError: null,
  sessions: [],
  activeSessionId: null,
  sessionStatus: "loading",
  sessionError: null,
  cards: [],
  cardStatus: "idle",
  cardError: null,
  uploads: [],
  syncStatus: "idle",
  lastSyncedLabel: "未同步",
});
const initialState = (): WorkspaceState => ({
  user: null,
  tenantRequired: false,
  canCreateWorkspace: false,
  workspaceStatus: "loading",
  workspaceError: null,
  workspaces: [],
  activeWorkspaceId: "",
  sidebarView: "files",
  rightPaneView: "evidence",
  selectedFileId: null,
  activeReference: null,
});
export function createWorkspaceController(
  seed = initialState(),
  client: WorkspaceApiClient = backend,
): WorkspaceController {
  const [state, setState] = createStore(seed);
  const requests = new Map<string, Promise<boolean>>();
  let streamingMessageSequence = 0;
  let workspaceLoadGeneration = 0;
  const index = (id: string) => state.workspaces.findIndex((workspace) => workspace.id === id);
  const activeWorkspace = createMemo(() =>
    state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId),
  );
  const activeSession = createMemo(() =>
    activeWorkspace()?.sessions.find(
      (session) => session.id === activeWorkspace()?.activeSessionId,
    ),
  );
  const canWrite = () => ["owner", "editor"].includes(activeWorkspace()?.role ?? "");
  const mapMessage = (workspaceId: string, message: SessionDetail["messages"][number]) => ({
    id: message.id,
    role: message.role,
    content: message.parts.map((part) =>
      part.type === "text"
        ? { type: "text" as const, text: part.text }
        : { type: "claim" as const, text: part.text, referenceIds: part.reference_ids },
    ),
    references: message.references
      .map((reference) => {
        const fileId = state.workspaces
          .find((workspace) => workspace.id === workspaceId)
          ?.files.find((file) => file.backendDocumentId === reference.document_id)?.id;
        return fileId
          ? {
              id: reference.id,
              ordinal: reference.ordinal,
              fileId,
              sectionId: reference.section_id,
              evidence: reference.evidence,
            }
          : undefined;
      })
      .filter((reference): reference is NonNullable<typeof reference> => Boolean(reference)),
  });
  const mapSession = (detail: SessionDetail) => ({
    id: detail.id,
    workspaceId: detail.workspace_id,
    title: detail.title,
    workflowId: detail.workflow_id,
    draft: "",
    responseStatus: "idle" as const,
    responseError: null,
    messages: detail.messages.map((message) => mapMessage(detail.workspace_id, message)),
  });
  const isCurrentLoad = (workspaceId: string, generation: number) =>
    state.activeWorkspaceId === workspaceId && workspaceLoadGeneration === generation;
  const loadWorkspaceData = async (workspaceId: string, generation: number) => {
    await Promise.all([
      loadFiles(workspaceId, generation),
      loadSessions(workspaceId, generation),
      loadCards(workspaceId, generation),
    ]);
  };
  const loadFiles = async (workspaceId: string, generation: number): Promise<boolean> => {
    const wi = index(workspaceId);
    if (wi < 0 || !isCurrentLoad(workspaceId, generation)) return false;
    setState("workspaces", wi, "fileStatus", "loading");
    setState("workspaces", wi, "fileError", null);
    try {
      const catalog = await client.listDocuments(workspaceId);
      if (!isCurrentLoad(workspaceId, generation)) return false;
      const kbIds = new Set(catalog.knowledgeBases.map((kb) => kb.id));
      const files = catalog.files
        .filter((file) => kbIds.has(file.knowledgeBaseId))
        .map((file) => ({
          id: file.id,
          backendDocumentId: file.id,
          name: file.name,
          kind: file.fileType || "File",
          sizeBytes: file.sizeBytes,
          category: "",
          path: file.filePath,
          tags: [],
          status:
            file.parseStatus === "completed" && file.enableStatus === "enabled"
              ? ("ready" as const)
              : file.parseStatus === "failed" || file.parseStatus === "cancelled"
                ? ("failed" as const)
                : ("processing" as const),
          statusDetail: `${file.parseStatus} · ${file.enableStatus}`,
          knowledgeBaseId: file.knowledgeBaseId,
        }));
      setState("workspaces", wi, "knowledgeBases", catalog.knowledgeBases);
      setState("workspaces", wi, "files", files);
      setState("workspaces", wi, "fileStatus", "idle");
      return true;
    } catch (error) {
      if (!isCurrentLoad(workspaceId, generation)) return false;
      setState("workspaces", wi, "fileStatus", "error");
      setState(
        "workspaces",
        wi,
        "fileError",
        error instanceof Error ? error.message : "加载文件失败。",
      );
      return false;
    }
  };
  const loadSessions = async (workspaceId: string, generation: number): Promise<boolean> => {
    const wi = index(workspaceId);
    if (wi < 0 || !isCurrentLoad(workspaceId, generation)) return false;
    setState("workspaces", wi, "sessionStatus", "loading");
    setState("workspaces", wi, "sessionError", null);
    try {
      const summaries = await client.listSessions(workspaceId);
      if (!isCurrentLoad(workspaceId, generation)) return false;
      if (
        summaries.length === 0 &&
        ["owner", "editor"].includes(state.workspaces[wi]?.role ?? "")
      ) {
        const detail = await client.createSession({
          workspace_id: workspaceId,
          title: labels.blank,
          workflow_id: "blank",
        });
        if (!isCurrentLoad(workspaceId, generation) || detail.workspace_id !== workspaceId)
          return false;
        const session = mapSession(detail);
        setState("workspaces", wi, "sessions", [session]);
        setState("workspaces", wi, "activeSessionId", session.id);
      } else {
        const details = await Promise.all(summaries.map((item) => client.fetchSession(item.id)));
        if (!isCurrentLoad(workspaceId, generation)) return false;
        const sessions = details
          .filter((item) => item.workspace_id === workspaceId)
          .map(mapSession);
        setState("workspaces", wi, "sessions", sessions);
        setState("workspaces", wi, "activeSessionId", sessions[0]?.id ?? null);
      }
      setState("workspaces", wi, "sessionStatus", "idle");
      return true;
    } catch (error) {
      if (!isCurrentLoad(workspaceId, generation)) return false;
      setState("workspaces", wi, "sessionStatus", "error");
      setState(
        "workspaces",
        wi,
        "sessionError",
        error instanceof Error ? error.message : "加载会话失败。",
      );
      return false;
    }
  };
  const loadCards = async (
    workspaceId = state.activeWorkspaceId ?? "",
    generation = workspaceLoadGeneration,
  ): Promise<boolean> => {
    const wi = index(workspaceId);
    if (wi < 0 || !isCurrentLoad(workspaceId, generation)) return false;
    setState("workspaces", wi, "cardStatus", "loading");
    setState("workspaces", wi, "cardError", null);
    try {
      const cards = await client.listCards(workspaceId);
      if (
        !isCurrentLoad(workspaceId, generation) ||
        !cards.every((card) => card.workspace_id === workspaceId)
      )
        return false;
      setState(
        "workspaces",
        wi,
        "cards",
        cards.map((card) => ({
          id: card.id,
          workspaceId: card.workspace_id,
          content: card.content,
          position: card.position,
        })),
      );
      setState("workspaces", wi, "cardStatus", "idle");
      return true;
    } catch (error) {
      if (!isCurrentLoad(workspaceId, generation)) return false;
      setState("workspaces", wi, "cardStatus", "error");
      setState(
        "workspaces",
        wi,
        "cardError",
        error instanceof Error ? error.message : "加载卡片失败。",
      );
      return false;
    }
  };
  const controller: WorkspaceController = {
    get state() {
      return state;
    },
    activeWorkspace,
    activeSession,
    async initializeSessions() {
      setState("workspaceStatus", "loading");
      try {
        const bootstrap = await client.fetchWorkspaceBootstrap();
        setState("user", bootstrap.user);
        setState("tenantRequired", bootstrap.tenantRequired);
        setState("canCreateWorkspace", bootstrap.canCreateWorkspace);
        setState("workspaces", bootstrap.workspaces.map(emptyWorkspace));
        const active =
          bootstrap.activeWorkspaceId && index(bootstrap.activeWorkspaceId) >= 0
            ? bootstrap.activeWorkspaceId
            : (bootstrap.workspaces[0]?.id ?? "");
        setState("activeWorkspaceId", active);
        setState("workspaceStatus", "idle");
        if (active) await loadWorkspaceData(active, ++workspaceLoadGeneration);
      } catch (error) {
        setState("workspaceStatus", "error");
        setState("workspaceError", error instanceof Error ? error.message : "加载工作区失败。");
      }
    },
    async selectWorkspace(id) {
      if (id === state.activeWorkspaceId || state.workspaceStatus === "switching" || index(id) < 0)
        return false;
      setState("workspaceStatus", "switching");
      setState("workspaceError", null);
      try {
        await client.switchWorkspace(id);
        setState("activeWorkspaceId", id);
        setState("selectedFileId", null);
        setState("activeReference", null);
        const wi = index(id);
        setState("workspaces", wi, "files", []);
        setState("workspaces", wi, "knowledgeBases", []);
        setState("workspaces", wi, "sessions", []);
        setState("workspaces", wi, "cards", []);
        setState("workspaceStatus", "idle");
        await loadWorkspaceData(id, ++workspaceLoadGeneration);
        return true;
      } catch (error) {
        setState("workspaceStatus", "error");
        setState("workspaceError", error instanceof Error ? error.message : "切换工作区失败。");
        return false;
      }
    },
    refreshFiles: () =>
      state.activeWorkspaceId
        ? loadFiles(state.activeWorkspaceId, workspaceLoadGeneration)
        : Promise.resolve(false),
    loadCards,
    async selectSession(id) {
      const workspace = activeWorkspace();
      const session = workspace?.sessions.find((item) => item.id === id);
      if (!workspace || !session) return false;
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      try {
        const detail = await client.fetchSession(id);
        if (!isCurrentLoad(workspaceId, generation) || detail.workspace_id !== workspaceId)
          return false;
        setState("workspaces", index(workspaceId), "sessions", (items) =>
          items.map((item) => (item.id === id ? mapSession(detail) : item)),
        );
        setState("workspaces", index(workspaceId), "activeSessionId", id);
        return true;
      } catch (error) {
        if (isCurrentLoad(workspaceId, generation))
          setState(
            "workspaces",
            index(workspaceId),
            "sessionError",
            error instanceof Error ? error.message : "加载会话失败。",
          );
        return false;
      }
    },
    async createSession(workflowId) {
      const workspace = activeWorkspace();
      if (!workspace || !canWrite()) return null;
      const workspaceId = workspace.id;
      const detail = await client.createSession({
        workspace_id: workspaceId,
        title: labels[workflowId],
        workflow_id: workflowId,
      });
      if (state.activeWorkspaceId !== workspaceId || detail.workspace_id !== workspaceId)
        return null;
      const wi = index(workspaceId);
      setState("workspaces", wi, "sessions", (items) => [...items, mapSession(detail)]);
      setState("workspaces", wi, "activeSessionId", detail.id);
      return detail.id;
    },
    async forkSession(id) {
      const detail = await client.forkSession(id);
      if (detail.workspace_id !== state.activeWorkspaceId) return null;
      setState("workspaces", index(detail.workspace_id), "sessions", (items) => [
        ...items,
        mapSession(detail),
      ]);
      return detail.id;
    },
    async renameSession(id, title) {
      const workspaceId = state.activeWorkspaceId;
      if (!workspaceId) return "not-found";
      if (!title.trim()) return "empty-name";
      if (title.length > 80) return "name-too-long";
      try {
        const result = await client.renameSession(id, title.trim());
        setState("workspaces", index(workspaceId), "sessions", (items) =>
          items.map((item) => (item.id === id ? { ...item, title: result.title } : item)),
        );
        return "renamed";
      } catch {
        return "not-found";
      }
    },
    async deleteSession(id) {
      const workspaceId = state.activeWorkspaceId;
      if (!workspaceId) return false;
      try {
        await client.deleteSession(id);
        setState("workspaces", index(workspaceId), "sessions", (items) =>
          items.filter((item) => item.id !== id),
        );
        return true;
      } catch {
        return false;
      }
    },
    async createCardFromSelection(content) {
      const workspace = activeWorkspace();
      if (!workspace || !canWrite() || !content.trim()) return null;
      const card = await client.createCard(workspace.id, content.trim());
      if (card.workspace_id !== workspace.id) return null;
      setState("workspaces", index(workspace.id), "cards", (cards) => [
        ...cards,
        {
          id: card.id,
          workspaceId: card.workspace_id,
          content: card.content,
          position: card.position,
        },
      ]);
      return card.id;
    },
    async reorderCards(cardIds) {
      const workspace = activeWorkspace();
      if (!workspace || !canWrite()) return false;
      const cards = await client.reorderCards(workspace.id, cardIds);
      if (cards.some((card) => card.workspace_id !== workspace.id)) return false;
      setState(
        "workspaces",
        index(workspace.id),
        "cards",
        cards.map((card) => ({
          id: card.id,
          workspaceId: card.workspace_id,
          content: card.content,
          position: card.position,
        })),
      );
      return true;
    },
    setSidebarView: (view) => setState("sidebarView", view),
    setRightPaneView: (view) => setState("rightPaneView", view),
    setDraft: (text) => {
      const workspace = activeWorkspace();
      const session = activeSession();
      if (workspace && session)
        setState("workspaces", index(workspace.id), "sessions", (items) =>
          items.map((item) => (item.id === session.id ? { ...item, draft: text } : item)),
        );
    },
    async selectFile(fileId) {
      setState("selectedFileId", fileId);
      setState("activeReference", null);
      return controller.loadDocument(fileId);
    },
    documentStatus: (fileId) => {
      const file = activeWorkspace()?.files.find((item) => item.id === fileId);
      return file?.document?.sections.length ? "loaded" : (file?.documentLoadStatus ?? "idle");
    },
    loadDocument(fileId) {
      const workspace = activeWorkspace();
      const file = workspace?.files.find((item) => item.id === fileId);
      if (!workspace || !file?.backendDocumentId) return Promise.resolve(false);
      const requestKey = `${workspace.id}:${fileId}`;
      const existing = requests.get(requestKey);
      if (existing) return existing;
      setState("workspaces", index(workspace.id), "files", (items) =>
        items.map((item) =>
          item.id === fileId ? { ...item, documentLoadStatus: "loading" as const } : item,
        ),
      );
      const request = client
        .fetchDocument(workspace.id, file.backendDocumentId)
        .then(
          (document) => {
            if (state.activeWorkspaceId !== workspace.id) return false;
            setState("workspaces", index(workspace.id), "files", (items) =>
              items.map((item) =>
                item.id === fileId
                  ? {
                      ...item,
                      document: { sections: document.sections },
                      documentLoadStatus: "loaded" as const,
                    }
                  : item,
              ),
            );
            return true;
          },
          () => false,
        )
        .finally(() => requests.delete(requestKey));
      requests.set(requestKey, request);
      return request;
    },
    async sendMessage() {
      const workspace = activeWorkspace();
      const session = activeSession();
      const submittedText = session?.draft.trim() ?? "";
      if (
        !workspace ||
        !session ||
        !canWrite() ||
        !submittedText ||
        session.responseStatus === "responding"
      )
        return false;

      const workspaceId = workspace.id;
      const sessionId = session.id;
      const updateSession = (update: (item: Session) => Session) => {
        const workspaceIndex = index(workspaceId);
        if (workspaceIndex < 0) return;
        setState("workspaces", workspaceIndex, "sessions", (sessions) =>
          sessions.map((item) => (item.id === sessionId ? update(item) : item)),
        );
      };
      let started = false;
      const streamingMessageId = `streaming-${sessionId}-${++streamingMessageSequence}`;
      let completed = false;
      updateSession((item) => ({
        ...item,
        draft: "",
        responseError: null,
        responseStatus: "responding",
      }));
      try {
        await client.streamChat(
          sessionId,
          { message: submittedText },
          {
            start: ({ message_id }) => {
              started = true;
              updateSession((item) =>
                item.messages.some((message) => message.id === message_id)
                  ? item
                  : {
                      ...item,
                      messages: [
                        ...item.messages,
                        {
                          id: message_id,
                          role: "user",
                          content: [{ type: "text", text: submittedText }],
                        },
                      ],
                    },
              );
            },
            title: ({ title }) => updateSession((item) => ({ ...item, title })),
            delta: ({ text }) => {
              updateSession((item) => {
                const streamingMessage = item.messages.find(
                  (message) => message.id === streamingMessageId,
                );
                if (!streamingMessage) {
                  return {
                    ...item,
                    messages: [
                      ...item.messages,
                      {
                        id: streamingMessageId,
                        role: "assistant" as const,
                        content: [{ type: "text" as const, text }],
                      },
                    ],
                  };
                }
                return {
                  ...item,
                  messages: item.messages.map((message) =>
                    message.id === streamingMessageId
                      ? {
                          ...message,
                          content: [
                            {
                              type: "text" as const,
                              text: message.content.map((part) => part.text).join("") + text,
                            },
                          ],
                        }
                      : message,
                  ),
                };
              });
            },
            complete: (response) => {
              completed = true;
              updateSession((item) => {
                const hasResponse = item.messages.some((message) => message.id === response.id);
                const messages = item.messages.filter(
                  (message) => message.id !== streamingMessageId,
                );
                return {
                  ...item,
                  messages: hasResponse
                    ? messages
                    : [...messages, mapMessage(workspaceId, response)],
                };
              });
            },
            error: ({ detail }) => {
              throw new Error(detail);
            },
          },
        );
        if (!completed) throw new Error("聊天流在完成前中断。");
        return true;
      } catch (error) {
        updateSession((item) => ({
          ...item,
          draft: !started && !item.draft ? submittedText : item.draft,
          responseError: error instanceof Error ? error.message : "发送消息失败。",
        }));
        return false;
      } finally {
        updateSession((item) => ({ ...item, responseStatus: "idle" }));
      }
    },
    activateReference(messageId, referenceId) {
      const workspace = activeWorkspace();
      const session = activeSession();
      const reference = session?.messages
        .find((message) => message.id === messageId)
        ?.references?.find((item) => item.id === referenceId);
      if (
        !workspace ||
        !session ||
        !reference ||
        !workspace.files.some((file) => file.id === reference.fileId)
      )
        return false;
      setState("selectedFileId", reference.fileId);
      setState("activeReference", {
        workspaceId: workspace.id,
        sessionId: session.id,
        messageId,
        referenceId,
      });
      return true;
    },
    clearActiveReference: () => setState("activeReference", null),
    addUploads: (files) => ({
      accepted: [],
      rejected: files.map((file) => ({ name: file.name, reason: "unsupported-type" as const })),
    }),
    removeUpload: () => false,
    updateUploadMetadata: () => false,
    approveUpload: () => null,
    retryFile: () => false,
    syncWorkspace: () => false,
    canManageWorkspace: () => activeWorkspace()?.role === "owner",
    canWriteWorkspace: canWrite,
    dispose: () => requests.clear(),
  };
  return controller;
}
