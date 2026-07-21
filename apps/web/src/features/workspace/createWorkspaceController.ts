import { createMemo } from "solid-js";
import { createStore } from "solid-js/store";
import type {
  KnowledgeCatalog,
  MockUserSummary,
  SharePermission,
  WorkspaceRecord,
} from "@/shared/contracts";
import type {
  ChatResponse,
  DocumentResponse,
  SessionDetail,
  SessionSummary,
  StreamHandlers,
  WorkspaceCard as WorkspaceCardContract,
} from "./api";
import {
  createSession as createBackendSession,
  createCard,
  deleteSession as deleteBackendSession,
  fetchDocument,
  fetchSession,
  forkSession as forkBackendSession,
  listCards,
  listDocuments,
  listSessions,
  renameSession as renameBackendSession,
  reorderCards as reorderBackendCards,
  streamChat,
} from "./api";
import { createMockWorkspaceState } from "./mock-data";
import type {
  FileId,
  RightPaneView,
  SessionId,
  SidebarView,
  UploadId,
  UploadMetadataPatch,
  WorkflowId,
  WorkspaceId,
  WorkspaceState,
} from "./model";
import { createMockWorkspaceGateway, type WorkspaceGateway } from "./tenantGateway";
export interface WorkspaceApiClient {
  fetchDocument(documentId: string): Promise<DocumentResponse>;
  listDocuments?(): Promise<KnowledgeCatalog>;
  listSessions?(workspaceId: string): Promise<SessionSummary[]>;
  createSession?(request: {
    workspace_id: string;
    title?: string;
    workflow_id?: WorkflowId;
  }): Promise<SessionDetail>;
  forkSession?(sessionId: string): Promise<SessionDetail>;
  fetchSession?(sessionId: string): Promise<SessionDetail>;
  renameSession?(sessionId: string, title: string): Promise<SessionSummary>;
  deleteSession?(sessionId: string): Promise<void>;
  listCards?(workspaceId: string): Promise<WorkspaceCardContract[]>;
  createCard?(workspaceId: string, content: string): Promise<WorkspaceCardContract>;
  reorderCards?(workspaceId: string, cardIds: string[]): Promise<WorkspaceCardContract[]>;
  streamChat?(
    sessionId: string,
    request: { message: string },
    handlers: StreamHandlers,
    signal?: AbortSignal,
  ): Promise<void>;
}

type TimerHandle = number | NodeJS.Timeout;

export interface WorkspaceController {
  readonly state: WorkspaceState;
  readonly activeWorkspace: () => WorkspaceState["workspaces"][number] | undefined;
  readonly activeSession: () =>
    | WorkspaceState["workspaces"][number]["sessions"][number]
    | undefined;
  selectWorkspace(id: WorkspaceId): boolean;
  createWorkspace(
    name: string,
  ): Promise<
    | { status: "created"; id: WorkspaceId }
    | { status: "empty-name" | "duplicate-name" | "name-too-long" }
  >;
  renameWorkspace(
    id: WorkspaceId,
    name: string,
  ): Promise<"renamed" | "empty-name" | "duplicate-name" | "name-too-long" | "not-found">;
  deleteWorkspace(id: WorkspaceId): Promise<"deleted" | "last-workspace" | "not-found">;
  selectSession(id: SessionId): Promise<boolean>;
  initializeSessions(): Promise<void>;
  refreshFiles(): Promise<boolean>;
  loadCards(workspaceId?: WorkspaceId): Promise<boolean>;
  createSession(workflowId: WorkflowId): Promise<SessionId | null>;
  forkSession(id: SessionId): Promise<SessionId | null>;
  createCardFromSelection(content: string): Promise<string | null>;
  reorderCards(cardIds: string[]): Promise<boolean>;
  renameSession(
    id: SessionId,
    title: string,
  ): Promise<"renamed" | "empty-name" | "name-too-long" | "not-found">;
  deleteSession(id: SessionId): Promise<boolean>;
  setSidebarView(view: SidebarView): void;
  setRightPaneView(view: RightPaneView): void;
  setDraft(text: string): void;
  selectFile(fileId: FileId): Promise<boolean>;
  documentStatus(fileId: FileId): "idle" | "loading" | "loaded" | "failed";
  loadDocument(fileId: FileId): Promise<boolean>;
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
  dispose(): void;
  searchWorkspaceUsers(query: string): Promise<MockUserSummary[]>;
  loadWorkspaceMembers(): Promise<boolean>;
  grantWorkspaceAccess(userId: string, permission: SharePermission): Promise<boolean>;
  updateWorkspaceAccess(userId: string, permission: SharePermission): Promise<boolean>;
  removeWorkspaceAccess(userId: string): Promise<boolean>;
  canManageWorkspace(): boolean;
  canWriteWorkspace(): boolean;
}

const supportedExtensions = new Set(["pdf", "ppt", "pptx", "doc", "docx", "md"]);
const labels: Record<WorkflowId, string> = {
  blank: "新对话",
  quiz: "Quiz 生成",
  cheatsheet: "Cheatsheet",
  "crash-course": "速通计划",
};

export function createWorkspaceController(
  seed = createMockWorkspaceState(),
  client: WorkspaceApiClient = {
    fetchDocument,
    listDocuments,
    listSessions,
    createSession: createBackendSession,
    forkSession: forkBackendSession,
    fetchSession,
    renameSession: renameBackendSession,
    deleteSession: deleteBackendSession,
    listCards,
    createCard,
    reorderCards: reorderBackendCards,
    streamChat,
  },
  workspaceGateway: WorkspaceGateway = createMockWorkspaceGateway(),
): WorkspaceController {
  const [state, setState] = createStore(seed);
  let messageCounter =
    state.workspaces
      .flatMap((workspace) => workspace.sessions)
      .flatMap((session) => session.messages).length + 1;
  let uploadCounter = 1;
  let fileCounter = state.workspaces.flatMap((workspace) => workspace.files).length + 1;
  const documentRequests = new Map<FileId, Promise<boolean>>();
  const documentStatus = (fileId: FileId) => {
    const file = activeWorkspace()?.files.find((item) => item.id === fileId);
    if (file?.document?.sections.length) return "loaded";
    return file?.documentLoadStatus ?? "idle";
  };
  const mapResponse = (response: ChatResponse, workspaceId: string) => {
    const workspace = state.workspaces.find((item) => item.id === workspaceId);
    if (!workspace || response.role !== "assistant") return undefined;
    const references = response.references.map((reference) => {
      if (!workspace.files.some((item) => item.backendDocumentId === reference.document_id))
        return undefined;
      const file = workspace.files.find((item) => item.backendDocumentId === reference.document_id);
      return file
        ? {
            id: reference.id,
            ordinal: reference.ordinal,
            fileId: file.id,
            sectionId: reference.section_id,
            evidence: reference.evidence,
          }
        : undefined;
    });
    if (references.some((reference) => !reference)) return undefined;
    const knownReferenceIds = new Set(references.map((reference) => reference?.id));
    if (
      response.parts.some(
        (part) =>
          part.type === "claim" && part.reference_ids.some((id) => !knownReferenceIds.has(id)),
      )
    )
      return undefined;
    return {
      references: references as NonNullable<(typeof references)[number]>[],
      content: response.parts.map((part) =>
        part.type === "text"
          ? { type: "text" as const, text: part.text }
          : { type: "claim" as const, text: part.text, referenceIds: part.reference_ids },
      ),
    };
  };
  const mapSession = (detail: SessionDetail, workspace: WorkspaceState["workspaces"][number]) => ({
    id: detail.id,
    workspaceId: detail.workspace_id,
    title: detail.title,
    workflowId: detail.workflow_id,
    draft: "",
    responseStatus: "idle" as const,
    responseError: null,
    messages: detail.messages.map((message) => {
      const mapped = mapResponse(
        { id: message.id, role: "assistant", parts: message.parts, references: message.references },
        workspace.id,
      );
      return message.role === "user"
        ? {
            id: message.id,
            role: "user" as const,
            content: message.parts.map((part) => ({ type: "text" as const, text: part.text })),
          }
        : {
            id: message.id,
            role: "assistant" as const,
            content: mapped?.content ?? [],
            references: mapped?.references,
          };
    }),
  });
  const mapCard = (item: WorkspaceCardContract) => ({
    id: item.id,
    workspaceId: item.workspace_id,
    content: item.content,
    position: item.position,
  });
  const timers = new Map<string, TimerHandle>();
  const activeWorkspace = createMemo(() =>
    state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId),
  );
  const activeSession = createMemo(() => {
    const workspace = activeWorkspace();
    return workspace?.sessions.find((session) => session.id === workspace.activeSessionId);
  });
  const key = (...parts: string[]) => parts.join(":");
  const clearTimer = (...parts: string[]) => {
    const timerKey = key(...parts);
    const timer = timers.get(timerKey);
    if (timer) clearTimeout(timer);
    timers.delete(timerKey);
  };
  const workspaceIndex = (id: WorkspaceId) =>
    state.workspaces.findIndex((workspace) => workspace.id === id);
  const activeIndexes = () => {
    const wi = workspaceIndex(state.activeWorkspaceId);
    if (wi < 0) return undefined;
    const si = state.workspaces[wi].sessions.findIndex(
      (session) => session.id === state.workspaces[wi].activeSessionId,
    );
    return si < 0 ? undefined : { wi, si };
  };
  const normalized = (value: string) => value.trim();
  const validName = (value: string, max: number) =>
    Array.from(normalized(value)).length <= max ? normalized(value) : undefined;
  const workspaceRecord = (workspace: WorkspaceState["workspaces"][number]): WorkspaceRecord => ({
    id: workspace.id,
    name: workspace.name,
    description: workspace.description ?? "",
    status: workspace.status ?? "active",
    created_at: "",
    updated_at: "",
    organizationId: `org-${workspace.id}`,
    myRole: workspace.myRole ?? "owner",
    defaultKnowledgeBaseId: `kb-${workspace.id}`,
  });
  const emptyWorkspace = (
    remote: WorkspaceRecord,
    lastSyncedLabel: string,
    template = state.workspaces[0],
  ) => ({
    id: remote.id,
    name: remote.name,
    description: remote.description,
    status: remote.status,
    organizationId: remote.organizationId,
    myRole: remote.myRole,
    defaultKnowledgeBaseId: remote.defaultKnowledgeBaseId,
    members: [],
    memberStatus: "idle" as const,
    memberError: null,
    files: template.files,
    knowledgeBases: template.knowledgeBases,
    fileStatus: "loading" as const,
    fileError: null,
    sessions: [],
    activeSessionId: null,
    sessionStatus: "loading" as const,
    sessionError: null,
    cards: [],
    cardStatus: "idle" as const,
    cardError: null,
    uploads: [],
    syncStatus: "idle" as const,
    lastSyncedLabel,
  });

  const controller: WorkspaceController = {
    get state() {
      return state;
    },
    activeWorkspace,
    initializeSessions,
    refreshFiles,
    loadCards,
    activeSession,
    selectWorkspace(id) {
      if (workspaceIndex(id) < 0) return false;
      setState("activeWorkspaceId", id);
      setState("activeReference", null);
      void loadCards(id);
      if (!state.selectedFileId) {
        const first = activeWorkspace()?.files.find((file) => file.status === "ready");
        if (first) void controller.selectFile(first.id);
      }
      return true;
    },
    async createWorkspace(name) {
      const value = validName(name, 60);
      if (value === "") return { status: "empty-name" as const };
      if (!value) return { status: "name-too-long" as const };
      try {
        const remote = await workspaceGateway.create({ name: value });
        setState("workspaces", state.workspaces.length, emptyWorkspace(remote, "刚刚创建"));
        setState("activeWorkspaceId", remote.id);
        return { status: "created" as const, id: remote.id };
      } catch (error) {
        return {
          status:
            error instanceof Error && error.message.includes("exists")
              ? ("duplicate-name" as const)
              : ("name-too-long" as const),
        };
      }
    },
    async renameWorkspace(id, name) {
      const wi = workspaceIndex(id);
      const value = validName(name, 60);
      if (wi < 0 || !controller.canManageWorkspace()) return "not-found";
      if (value === "") return "empty-name";
      if (!value) return "name-too-long";
      try {
        const remote = await workspaceGateway.update(id, { name: value });
        setState("workspaces", wi, "name", remote.name);
        setState("workspaces", wi, "description", remote.description);
        return "renamed";
      } catch {
        return "not-found";
      }
    },
    async deleteWorkspace(id) {
      const wi = workspaceIndex(id);
      if (wi < 0 || !controller.canManageWorkspace()) return "not-found";
      try {
        await workspaceGateway.delete(id);
        setState("workspaces", (items) => items.filter((item) => item.id !== id));
        if (state.activeWorkspaceId === id)
          setState("activeWorkspaceId", state.workspaces[0]?.id ?? "");
        return "deleted";
      } catch (error) {
        return error instanceof Error && error.message.includes("last workspace")
          ? "last-workspace"
          : "not-found";
      }
    },
    async selectSession(id) {
      const wi = workspaceIndex(state.activeWorkspaceId);
      const si =
        wi < 0 ? -1 : state.workspaces[wi].sessions.findIndex((session) => session.id === id);
      if (si < 0 || !client.fetchSession) return false;
      const previous = state.workspaces[wi].activeSessionId;
      setState("workspaces", wi, "activeSessionId", id);
      setState("workspaces", wi, "sessionStatus", "loading");
      setState("workspaces", wi, "sessionError", null);
      setState("activeReference", null);
      try {
        const detail = await client.fetchSession(id);
        if (state.workspaces[wi]?.activeSessionId !== id) return false;
        setState("workspaces", wi, "sessions", si, (session) => ({
          ...session,
          ...mapSession(detail, state.workspaces[wi]),
        }));
        setState("workspaces", wi, "sessionStatus", "idle");
        return true;
      } catch (error) {
        setState("workspaces", wi, "activeSessionId", previous);
        setState("workspaces", wi, "sessionStatus", "error");
        setState(
          "workspaces",
          wi,
          "sessionError",
          error instanceof Error ? error.message : "加载会话失败。",
        );
        return false;
      }
    },
    async createSession(workflowId) {
      const workspace = activeWorkspace();
      if (!workspace || !controller.canWriteWorkspace() || !client.createSession) return null;
      try {
        const detail = await client.createSession({
          workspace_id: workspace.id,
          title: labels[workflowId],
          workflow_id: workflowId,
        });
        const wi = workspaceIndex(workspace.id);
        if (wi < 0) return null;
        setState("workspaces", wi, "sessions", (items) => [
          ...items,
          mapSession(detail, state.workspaces[wi]),
        ]);
        setState("workspaces", wi, "activeSessionId", detail.id);
        setState("activeReference", null);
        return detail.id;
      } catch (error) {
        const wi = workspaceIndex(workspace.id);
        if (wi >= 0)
          setState(
            "workspaces",
            wi,
            "sessionError",
            error instanceof Error ? error.message : "创建会话失败。",
          );
        return null;
      }
    },
    async forkSession(id) {
      const workspace = activeWorkspace();
      const session = workspace?.sessions.find((item) => item.id === id);
      if (!controller.canWriteWorkspace()) return null;
      if (
        !workspace ||
        !session ||
        workspace.sessionStatus === "loading" ||
        session.responseStatus === "responding" ||
        !client.forkSession
      )
        return null;
      try {
        const detail = await client.forkSession(id);
        const wi = workspaceIndex(workspace.id);
        if (wi < 0 || detail.workspace_id !== workspace.id) return null;
        setState("workspaces", wi, "sessions", (items) => [
          ...items,
          mapSession(detail, state.workspaces[wi]),
        ]);
        setState("workspaces", wi, "activeSessionId", detail.id);
        setState("activeReference", null);
        return detail.id;
      } catch (error) {
        const wi = workspaceIndex(workspace.id);
        if (wi >= 0)
          setState(
            "workspaces",
            wi,
            "sessionError",
            error instanceof Error ? error.message : "Fork 会话失败。",
          );
        return null;
      }
    },
    async createCardFromSelection(content) {
      const workspace = activeWorkspace();
      const value = content.trim();
      if (
        !workspace ||
        !controller.canWriteWorkspace() ||
        !value ||
        Array.from(value).length > 5000 ||
        !client.createCard
      )
        return null;
      try {
        const card = await client.createCard(workspace.id, value);
        const wi = workspaceIndex(workspace.id);
        if (wi < 0 || card.workspace_id !== workspace.id) return null;
        setState("workspaces", wi, "cards", (items) => [...items, mapCard(card)]);
        setState("rightPaneView", "board");
        return card.id;
      } catch {
        return null;
      }
    },
    async reorderCards(cardIds) {
      const workspace = activeWorkspace();
      if (
        !workspace ||
        !controller.canWriteWorkspace() ||
        !client.reorderCards ||
        workspace.cardStatus === "saving"
      )
        return false;
      const known = new Set(workspace.cards.map((card) => card.id));
      if (
        cardIds.length !== workspace.cards.length ||
        new Set(cardIds).size !== cardIds.length ||
        cardIds.some((id) => !known.has(id))
      )
        return false;
      const wi = workspaceIndex(workspace.id);
      const original = [...workspace.cards];
      const cardsById = new Map(original.map((card) => [card.id, card]));
      const optimistic = cardIds.flatMap((id) => {
        const card = cardsById.get(id);
        return card ? [card] : [];
      });
      setState("workspaces", wi, "cards", optimistic);
      setState("workspaces", wi, "cardStatus", "saving");
      setState("workspaces", wi, "cardError", null);
      try {
        const cards = await client.reorderCards(workspace.id, cardIds);
        if (
          cards.length !== cardIds.length ||
          new Set(cards.map((card) => card.id)).size !== cardIds.length ||
          cards.some((card) => card.workspace_id !== workspace.id || !known.has(card.id))
        )
          throw new Error("Invalid card order response");
        if (workspaceIndex(workspace.id) >= 0) {
          setState("workspaces", wi, "cards", cards.map(mapCard));
          setState("workspaces", wi, "cardStatus", "idle");
        }
        return true;
      } catch (error) {
        if (workspaceIndex(workspace.id) >= 0) {
          setState("workspaces", wi, "cards", original);
          setState("workspaces", wi, "cardStatus", "error");
          setState(
            "workspaces",
            wi,
            "cardError",
            error instanceof Error ? error.message : "排序卡片失败。",
          );
        }
        return false;
      }
    },
    async renameSession(id, title) {
      const value = validName(title, 80);
      if (value === "") return "empty-name";
      if (!value) return "name-too-long";
      const wi = workspaceIndex(state.activeWorkspaceId);
      const si =
        wi < 0 ? -1 : state.workspaces[wi].sessions.findIndex((session) => session.id === id);
      if (si < 0 || !controller.canWriteWorkspace() || !client.renameSession) return "not-found";
      try {
        const summary = await client.renameSession(id, value);
        setState("workspaces", wi, "sessions", si, "title", summary.title);
        return "renamed";
      } catch {
        return "not-found";
      }
    },
    async deleteSession(id) {
      const wi = workspaceIndex(state.activeWorkspaceId);
      const si =
        wi < 0 ? -1 : state.workspaces[wi].sessions.findIndex((session) => session.id === id);
      if (si < 0 || !controller.canWriteWorkspace() || !client.deleteSession) return false;
      const workspace = state.workspaces[wi];
      try {
        await client.deleteSession(id);
        const next = workspace.sessions[si + 1] ?? workspace.sessions[si - 1];
        setState("workspaces", wi, "sessions", (items) =>
          items.filter((session) => session.id !== id),
        );
        if (workspace.activeSessionId === id) {
          if (next) await controller.selectSession(next.id);
          else await controller.createSession("blank");
        }
        if (state.activeReference?.sessionId === id) setState("activeReference", null);
        return true;
      } catch {
        return false;
      }
    },
    setSidebarView(view) {
      setState("sidebarView", view);
    },
    setRightPaneView(view) {
      setState("rightPaneView", view);
    },
    setDraft(text) {
      const indexes = activeIndexes();
      if (indexes) setState("workspaces", indexes.wi, "sessions", indexes.si, "draft", text);
    },
    documentStatus,
    async selectFile(fileId) {
      const workspace = activeWorkspace();
      const file = workspace?.files.find((item) => item.id === fileId);
      if (!file?.backendDocumentId) return false;
      setState("activeReference", null);
      setState("selectedFileId", fileId);
      setState("rightPaneView", "evidence");
      return controller.loadDocument(fileId);
    },
    loadDocument(fileId) {
      const existing = documentRequests.get(fileId);
      if (existing) return existing;
      const workspace = activeWorkspace();
      const wi = workspace ? workspaceIndex(workspace.id) : -1;
      const file =
        wi < 0 ? undefined : state.workspaces[wi].files.find((item) => item.id === fileId);
      if (!file?.backendDocumentId) return Promise.resolve(false);
      if (file.document?.sections.length) return Promise.resolve(true);
      setState(
        "workspaces",
        wi,
        "files",
        (item) => item.id === fileId,
        "documentLoadStatus",
        "loading",
      );
      const request = client
        .fetchDocument(file.backendDocumentId)
        .then((document: DocumentResponse) => {
          const currentWi = workspaceIndex(workspace?.id ?? "");
          const currentFi =
            currentWi < 0
              ? -1
              : state.workspaces[currentWi].files.findIndex((item) => item.id === fileId);
          if (currentFi < 0) return false;
          setState("workspaces", currentWi, "files", currentFi, {
            document: { sections: document.sections },
            documentLoadStatus: "loaded",
          });
          return true;
        })
        .catch(() => {
          const currentWi = workspaceIndex(workspace?.id ?? "");
          const currentFi =
            currentWi < 0
              ? -1
              : state.workspaces[currentWi].files.findIndex((item) => item.id === fileId);
          if (currentFi >= 0)
            setState("workspaces", currentWi, "files", currentFi, "documentLoadStatus", "failed");
          return false;
        })
        .finally(() => documentRequests.delete(fileId));
      documentRequests.set(fileId, request);
      return request;
    },
    async sendMessage() {
      const indexes = activeIndexes();
      if (!indexes || !controller.canWriteWorkspace() || !client.streamChat) return false;
      const session = state.workspaces[indexes.wi].sessions[indexes.si];
      const prompt = session.draft.trim();
      if (!prompt || session.responseStatus === "responding") return false;
      const workspaceId = state.workspaces[indexes.wi].id;
      const sessionId = session.id;
      const temporaryId = `stream-${messageCounter++}`;
      setState("workspaces", indexes.wi, "sessions", indexes.si, "messages", (messages) => [
        ...messages,
        {
          id: `message-${messageCounter++}`,
          role: "user" as const,
          content: [{ type: "text" as const, text: prompt }],
        },
        {
          id: temporaryId,
          role: "assistant" as const,
          content: [{ type: "text" as const, text: "" }],
        },
      ]);
      setState("workspaces", indexes.wi, "sessions", indexes.si, "draft", "");
      setState("workspaces", indexes.wi, "sessions", indexes.si, "responseStatus", "responding");
      setState("workspaces", indexes.wi, "sessions", indexes.si, "responseError", null);
      let completed = false;
      const current = () => {
        const wi = workspaceIndex(workspaceId);
        const si =
          wi < 0 ? -1 : state.workspaces[wi].sessions.findIndex((item) => item.id === sessionId);
        return wi >= 0 && si >= 0 ? { wi, si } : undefined;
      };
      try {
        await client.streamChat(
          sessionId,
          { message: prompt },
          {
            start: () => undefined,
            title: ({ title }) => {
              const active = current();
              if (active) setState("workspaces", active.wi, "sessions", active.si, "title", title);
            },
            delta: ({ text }) => {
              const active = current();
              if (!active) return;
              setState("workspaces", active.wi, "sessions", active.si, "messages", (messages) =>
                messages.map((message) =>
                  message.id === temporaryId
                    ? {
                        ...message,
                        content: [{ type: "text" as const, text: message.content[0]?.text + text }],
                      }
                    : message,
                ),
              );
            },
            complete: (response) => {
              const active = current();
              if (!active || response.parts.length === 0) throw new Error("回答数据无效，请重试。");
              const mapped = mapResponse(response, workspaceId);
              if (!mapped) throw new Error("回答数据无效，请重试。");
              completed = true;
              setState("workspaces", active.wi, "sessions", active.si, "messages", (messages) =>
                messages.map((message) =>
                  message.id === temporaryId
                    ? {
                        id: response.id,
                        role: "assistant" as const,
                        content: mapped.content,
                        references: mapped.references,
                      }
                    : message,
                ),
              );
            },
            error: ({ detail }) => {
              throw new Error(detail);
            },
          },
        );
        const active = current();
        if (!completed) throw new Error("回答数据无效，请重试。");
        if (active)
          setState("workspaces", active.wi, "sessions", active.si, "responseStatus", "idle");
        return true;
      } catch (error) {
        const active = current();
        if (active) {
          setState("workspaces", active.wi, "sessions", active.si, "messages", (messages) =>
            messages.filter((message) => message.id !== temporaryId),
          );
          setState("workspaces", active.wi, "sessions", active.si, "responseStatus", "idle");
          setState(
            "workspaces",
            active.wi,
            "sessions",
            active.si,
            "responseError",
            error instanceof Error ? error.message : "回答生成失败，请重试。",
          );
        }
        return false;
      }
    },
    activateReference(messageId, referenceId) {
      const workspace = activeWorkspace();
      const session = activeSession();
      const message = session?.messages.find(
        (item) => item.id === messageId && item.role === "assistant",
      );
      const reference = message?.references?.find((item) => item.id === referenceId);
      const valid = reference && workspace?.files.some((file) => file.id === reference.fileId);
      if (!workspace || !session || !valid) return false;
      setState("selectedFileId", reference.fileId);
      setState("rightPaneView", "evidence");
      setState("activeReference", {
        workspaceId: workspace.id,
        sessionId: session.id,
        messageId,
        referenceId,
      });
      return true;
    },
    clearActiveReference() {
      setState("activeReference", null);
    },
    addUploads(files) {
      const workspace = controller.canWriteWorkspace() ? activeWorkspace() : undefined;
      if (!workspace)
        return {
          accepted: [],
          rejected: files.map((file) => ({ name: file.name, reason: "unsupported-type" as const })),
        };
      const accepted: UploadId[] = [];
      const rejected: { name: string; reason: "unsupported-type" | "duplicate" }[] = [];
      const wi = workspaceIndex(workspace.id);
      for (const file of files) {
        const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
        if (!supportedExtensions.has(extension)) {
          rejected.push({ name: file.name, reason: "unsupported-type" });
          continue;
        }
        if (
          state.workspaces[wi].uploads.some(
            (upload) =>
              upload.name === file.name &&
              upload.sizeBytes === file.size &&
              upload.status !== "indexed",
          )
        ) {
          rejected.push({ name: file.name, reason: "duplicate" });
          continue;
        }
        const id = `upload-${uploadCounter++}`;
        const nameWithoutExtension = file.name.replace(/\.[^.]+$/, "");
        setState("workspaces", wi, "uploads", state.workspaces[wi].uploads.length, {
          id,
          workspaceId: workspace.id,
          name: file.name,
          sizeBytes: file.size,
          mimeType: file.type,
          status: "processing",
          progress: 12,
          metadata: {
            title: nameWithoutExtension,
            summary: "",
            tags: [],
            category: "Lecture",
            path: "/SE2303/Week04",
          },
        });
        accepted.push(id);
        const advance = setTimeout(
          () =>
            setState("workspaces", wi, "uploads", (uploads) =>
              uploads.map((upload) =>
                upload.id === id && upload.status === "processing"
                  ? { ...upload, progress: 68 }
                  : upload,
              ),
            ),
          450,
        );
        const complete = setTimeout(() => {
          timers.delete(key("upload", workspace.id, id));
          setState("workspaces", wi, "uploads", (uploads) =>
            uploads.map((upload) =>
              upload.id === id && upload.status === "processing"
                ? { ...upload, progress: 100, status: "review" }
                : upload,
            ),
          );
        }, 900);
        timers.set(key("upload", workspace.id, id), complete);
        timers.set(key("upload-step", workspace.id, id), advance);
      }
      return { accepted, rejected };
    },
    removeUpload(id) {
      const workspace = activeWorkspace();
      const upload = workspace?.uploads.find((item) => item.id === id);
      if (!workspace || !controller.canWriteWorkspace() || !upload || upload.status === "indexed")
        return false;
      clearTimer("upload", workspace.id, id);
      clearTimer("upload-step", workspace.id, id);
      const wi = workspaceIndex(workspace.id);
      setState("workspaces", wi, "uploads", (uploads) => uploads.filter((item) => item.id !== id));
      return true;
    },
    updateUploadMetadata(id, patch) {
      const workspace = activeWorkspace();
      const wi = workspace && controller.canWriteWorkspace() ? workspaceIndex(workspace.id) : -1;
      const ui =
        wi < 0
          ? -1
          : state.workspaces[wi].uploads.findIndex(
              (item) => item.id === id && item.status === "review",
            );
      if (ui < 0) return false;
      setState("workspaces", wi, "uploads", ui, "metadata", (metadata) => ({
        ...metadata,
        ...patch,
      }));
      return true;
    },
    approveUpload(id) {
      const workspace = activeWorkspace();
      const wi = workspace && controller.canWriteWorkspace() ? workspaceIndex(workspace.id) : -1;
      const ui = wi < 0 ? -1 : state.workspaces[wi].uploads.findIndex((item) => item.id === id);
      const upload = ui >= 0 ? state.workspaces[wi].uploads[ui] : undefined;
      if (upload?.status !== "review" || !upload.metadata.title.trim()) return null;
      const fileId = `file-${fileCounter++}`;
      setState("workspaces", wi, "uploads", ui, "status", "indexed");
      setState("workspaces", wi, "files", state.workspaces[wi].files.length, {
        id: fileId,
        name: upload.name,
        kind: upload.name.split(".").pop()?.toUpperCase() ?? "FILE",
        sizeBytes: upload.sizeBytes,
        category: upload.metadata.category,
        path: upload.metadata.path,
        document: { sections: [] },
        status: "ready",
        statusDetail: upload.metadata.summary || "已建立索引",
      });
      setState("sidebarView", "files");
      return fileId;
    },
    retryFile(fileId) {
      const workspace = activeWorkspace();
      const wi = workspace ? workspaceIndex(workspace.id) : -1;
      const fi =
        wi < 0
          ? -1
          : state.workspaces[wi].files.findIndex(
              (file) => file.id === fileId && file.status === "failed",
            );
      if (fi < 0 || !workspace || !controller.canWriteWorkspace()) return false;
      setState("workspaces", wi, "files", fi, "status", "processing");
      const timerKey = key("retry", workspace.id, fileId);
      timers.set(
        timerKey,
        setTimeout(() => {
          timers.delete(timerKey);
          const currentWi = workspaceIndex(workspace.id);
          const currentFi =
            currentWi < 0
              ? -1
              : state.workspaces[currentWi].files.findIndex((file) => file.id === fileId);
          if (currentFi >= 0) {
            setState("workspaces", currentWi, "files", currentFi, "status", "ready");
            setState("workspaces", currentWi, "files", currentFi, "statusDetail", "解析完成");
          }
        }, 700),
      );
      return true;
    },
    syncWorkspace() {
      const workspace = activeWorkspace();
      if (!workspace || workspace.syncStatus === "syncing") return false;
      const wi = workspaceIndex(workspace.id);
      setState("workspaces", wi, "syncStatus", "syncing");
      setState("workspaces", wi, "lastSyncedLabel", "正在同步元数据…");
      const timerKey = key("sync", workspace.id);
      timers.set(
        timerKey,
        setTimeout(() => {
          timers.delete(timerKey);
          const current = workspaceIndex(workspace.id);
          if (current >= 0) {
            setState("workspaces", current, "syncStatus", "idle");
            setState("workspaces", current, "lastSyncedLabel", "刚刚同步");
          }
        }, 700),
      );
      return true;
    },
    canManageWorkspace() {
      return activeWorkspace()?.myRole === "owner";
    },
    canWriteWorkspace() {
      const role = activeWorkspace()?.myRole;
      return role === "owner" || role === "editor";
    },
    async loadWorkspaceMembers() {
      const workspace = activeWorkspace();
      if (!workspace) return false;
      const wi = workspaceIndex(workspace.id);
      setState("workspaces", wi, "memberStatus", "loading");
      try {
        const members = await workspaceGateway.members(workspaceRecord(workspace));
        setState("workspaces", wi, "members", members);
        setState("workspaces", wi, "memberStatus", "idle");
        return true;
      } catch (error) {
        setState("workspaces", wi, "memberStatus", "error");
        setState(
          "workspaces",
          wi,
          "memberError",
          error instanceof Error ? error.message : "加载成员失败。",
        );
        return false;
      }
    },
    async searchWorkspaceUsers(query) {
      const workspace = activeWorkspace();
      return workspace && query.trim()
        ? workspaceGateway.searchUsers(workspaceRecord(workspace), query)
        : [];
    },
    async grantWorkspaceAccess(userId, permission) {
      const workspace = activeWorkspace();
      if (workspace?.myRole !== "owner") return false;
      try {
        await workspaceGateway.grant(workspaceRecord(workspace), userId, permission);
        return controller.loadWorkspaceMembers();
      } catch {
        return false;
      }
    },
    async updateWorkspaceAccess(userId, permission) {
      const workspace = activeWorkspace();
      if (workspace?.myRole !== "owner") return false;
      try {
        await workspaceGateway.updateAccess(workspaceRecord(workspace), userId, permission);
        return controller.loadWorkspaceMembers();
      } catch {
        return false;
      }
    },
    async removeWorkspaceAccess(userId) {
      const workspace = activeWorkspace();
      if (workspace?.myRole !== "owner") return false;
      try {
        await workspaceGateway.remove(workspaceRecord(workspace), userId);
        return controller.loadWorkspaceMembers();
      } catch {
        return false;
      }
    },
    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      documentRequests.clear();
    },
  };
  async function loadCards(workspaceId = state.activeWorkspaceId): Promise<boolean> {
    const wi = workspaceIndex(workspaceId);
    if (wi < 0 || !client.listCards) return false;
    setState("workspaces", wi, "cardStatus", "loading");
    try {
      const cards = await client.listCards(workspaceId);
      setState("workspaces", wi, "cards", cards.map(mapCard));
      setState("workspaces", wi, "cardStatus", "idle");
      return true;
    } catch (error) {
      setState("workspaces", wi, "cardStatus", "error");
      setState(
        "workspaces",
        wi,
        "cardError",
        error instanceof Error ? error.message : "加载卡片失败。",
      );
      return false;
    }
  }
  async function initializeSessions(): Promise<void> {
    try {
      let remotes = await workspaceGateway.list();
      if (!remotes.length)
        remotes = [await workspaceGateway.create({ name: "SE2303-01 软件工程" })];
      const template = state.workspaces[0];
      setState(
        "workspaces",
        remotes.map((item) => emptyWorkspace(item, "刚刚同步", template)),
      );
      const active = remotes.some((item) => item.id === state.activeWorkspaceId)
        ? state.activeWorkspaceId
        : remotes[0].id;
      setState("activeWorkspaceId", active);
      for (const remote of remotes) {
        const wi = workspaceIndex(remote.id);
        const summaries = (await client.listSessions?.(remote.id)) ?? [];
        const details = await Promise.all(summaries.map((item) => client.fetchSession?.(item.id)));
        const sessions = details.filter(
          (item): item is SessionDetail => item !== undefined && item.workspace_id === remote.id,
        );
        if (!sessions.length && remote.id === active && client.createSession)
          sessions.push(
            await client.createSession({ workspace_id: remote.id, workflow_id: "blank" }),
          );
        setState(
          "workspaces",
          wi,
          "sessions",
          sessions.map((item) => mapSession(item, state.workspaces[wi])),
        );
        setState("workspaces", wi, "activeSessionId", sessions[0]?.id ?? null);
        setState("workspaces", wi, "sessionStatus", "idle");
        await loadCards(remote.id);
      }
      await refreshFiles();
    } catch (error) {
      const wi = workspaceIndex(state.activeWorkspaceId);
      if (wi >= 0) {
        setState("workspaces", wi, "sessionStatus", "error");
        setState(
          "workspaces",
          wi,
          "sessionError",
          error instanceof Error ? error.message : "加载工作区失败。",
        );
      }
    }
  }
  async function refreshFiles(): Promise<boolean> {
    if (!client.listDocuments) return false;
    for (let wi = 0; wi < state.workspaces.length; wi++)
      setState("workspaces", wi, "fileStatus", "loading");
    try {
      const catalog = await client.listDocuments();
      const files = catalog.files.map((item) => ({
        id: item.id,
        backendDocumentId: item.id,
        name: item.name,
        kind: item.fileType || "File",
        sizeBytes: item.sizeBytes,
        category: "",
        path: item.filePath,
        tags: [],
        status:
          item.parseStatus === "completed" && item.enableStatus === "enabled"
            ? ("ready" as const)
            : item.parseStatus === "failed" || item.parseStatus === "cancelled"
              ? ("failed" as const)
              : ("processing" as const),
        statusDetail: `${item.parseStatus} · ${item.enableStatus}`,
        knowledgeBaseId: item.knowledgeBaseId,
      }));
      for (let wi = 0; wi < state.workspaces.length; wi++) {
        setState("workspaces", wi, "knowledgeBases", catalog.knowledgeBases);
        setState("workspaces", wi, "files", files);
        setState("workspaces", wi, "fileStatus", "idle");
      }
      if (!state.selectedFileId) {
        const first = files.find((file) => file.status === "ready");
        if (first) await controller.selectFile(first.id);
      }
      return true;
    } catch (error) {
      for (let wi = 0; wi < state.workspaces.length; wi++) {
        setState("workspaces", wi, "fileStatus", "error");
        setState(
          "workspaces",
          wi,
          "fileError",
          error instanceof Error ? error.message : "加载文件失败。",
        );
      }
      return false;
    }
  }
  return controller;
}
