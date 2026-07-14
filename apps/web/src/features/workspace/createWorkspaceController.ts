import { createMemo } from "solid-js";
import { createStore } from "solid-js/store";
import type {
  ChatResponse,
  DocumentResponse,
  SessionDetail,
  SessionSummary,
  StreamHandlers,
} from "./api";
import {
  createSession as createBackendSession,
  deleteSession as deleteBackendSession,
  fetchDocument,
  fetchSession,
  listSessions,
  renameSession as renameBackendSession,
  streamChat,
} from "./api";
import { createMockWorkspaceState } from "./mock-data";
import type {
  FileId,
  SessionId,
  SidebarView,
  UploadId,
  UploadMetadataPatch,
  WorkflowId,
  WorkspaceId,
  WorkspaceState,
} from "./model";

export interface WorkspaceApiClient {
  fetchDocument(documentId: string): Promise<DocumentResponse>;
  listSessions?(): Promise<SessionSummary[]>;
  createSession?(request: { title?: string; workflow_id?: WorkflowId }): Promise<SessionDetail>;
  fetchSession?(sessionId: string): Promise<SessionDetail>;
  renameSession?(sessionId: string, title: string): Promise<SessionSummary>;
  deleteSession?(sessionId: string): Promise<void>;
  streamChat?(
    sessionId: string,
    request: { message: string; document_ids: string[] },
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
  ):
    | { status: "created"; id: WorkspaceId }
    | { status: "empty-name" | "duplicate-name" | "name-too-long" };
  renameWorkspace(
    id: WorkspaceId,
    name: string,
  ): "renamed" | "empty-name" | "duplicate-name" | "name-too-long" | "not-found";
  deleteWorkspace(id: WorkspaceId): "deleted" | "last-workspace" | "not-found";
  selectSession(id: SessionId): Promise<boolean>;
  initializeSessions(): Promise<void>;
  createSession(workflowId: WorkflowId): Promise<SessionId | null>;
  renameSession(
    id: SessionId,
    title: string,
  ): Promise<"renamed" | "empty-name" | "name-too-long" | "not-found">;
  deleteSession(id: SessionId): Promise<boolean>;
  setSidebarView(view: SidebarView): void;
  setWorkspaceView(view: WorkspaceState["workspaceView"]): void;
  setDraft(text: string): void;
  toggleFileReference(fileId: FileId): boolean;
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
    listSessions,
    createSession: createBackendSession,
    fetchSession,
    renameSession: renameBackendSession,
    deleteSession: deleteBackendSession,
    streamChat,
  },
): WorkspaceController {
  const [state, setState] = createStore(seed);
  let workspaceCounter = state.workspaces.length + 1;
  let sessionCounter =
    state.workspaces.reduce((count, workspace) => count + workspace.sessions.length, 0) + 1;
  let messageCounter =
    state.workspaces
      .flatMap((workspace) => workspace.sessions)
      .flatMap((session) => session.messages).length + 1;
  let uploadCounter = 1;
  let fileCounter = state.workspaces.flatMap((workspace) => workspace.files).length + 1;
  const documentRequests = new Map<FileId, Promise<boolean>>();
  const documentStates = new Map<FileId, "idle" | "loading" | "loaded" | "failed">();
  const documentStatus = (fileId: FileId) =>
    documentStates.get(fileId) ??
    (state.workspaces.some((workspace) =>
      workspace.files.some((file) => file.id === fileId && file.document?.sections.length),
    )
      ? "loaded"
      : "idle");
  const mapResponse = (
    response: ChatResponse,
    workspaceId: string,
    requestedDocumentIds: string[],
  ) => {
    const workspace = state.workspaces.find((item) => item.id === workspaceId);
    if (!workspace || response.role !== "assistant") return undefined;
    const references = response.references.map((reference) => {
      if (!requestedDocumentIds.includes(reference.document_id)) return undefined;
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
    workspaceId: workspace.id,
    title: detail.title,
    workflowId: detail.workflow_id,
    draft: "",
    responseStatus: "idle" as const,
    responseError: null,
    messages: detail.messages.map((message) => {
      const mapped = mapResponse(
        { id: message.id, role: "assistant", parts: message.parts, references: message.references },
        workspace.id,
        workspace.files.flatMap((file) => (file.backendDocumentId ? [file.backendDocumentId] : [])),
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

  const controller: WorkspaceController = {
    get state() {
      return state;
    },
    activeWorkspace,
    initializeSessions,
    activeSession,
    selectWorkspace(id) {
      if (workspaceIndex(id) < 0) return false;
      setState("activeWorkspaceId", id);
      setState("activeReference", null);
      return true;
    },
    createWorkspace(name) {
      const value = validName(name, 60);
      if (value === "") return { status: "empty-name" };
      if (!value) return { status: "name-too-long" };
      if (
        state.workspaces.some(
          (workspace) => workspace.name.toLocaleLowerCase() === value.toLocaleLowerCase(),
        )
      )
        return { status: "duplicate-name" };
      const id = `workspace-${workspaceCounter++}`;
      const sessionId = `session-${sessionCounter++}`;
      setState("workspaces", state.workspaces.length, {
        id,
        name: value,
        files: [],
        referencedFileIds: [],
        sessions: [
          {
            id: sessionId,
            workspaceId: id,
            title: "新对话",
            workflowId: "blank",
            messages: [],
            draft: "",
            responseStatus: "idle",
            responseError: null,
          },
        ],
        activeSessionId: sessionId,
        boardColumns: [],
        mapNodes: [],
        uploads: [],
        syncStatus: "idle",
        lastSyncedLabel: "刚刚创建",
      });
      setState("activeWorkspaceId", id);
      setState("activeReference", null);
      return { status: "created", id };
    },
    renameWorkspace(id, name) {
      const wi = workspaceIndex(id);
      if (wi < 0) return "not-found";
      const value = validName(name, 60);
      if (value === "") return "empty-name";
      if (!value) return "name-too-long";
      if (
        state.workspaces.some(
          (workspace) =>
            workspace.id !== id && workspace.name.toLocaleLowerCase() === value.toLocaleLowerCase(),
        )
      )
        return "duplicate-name";
      setState("workspaces", wi, "name", value);
      return "renamed";
    },
    deleteWorkspace(id) {
      const wi = workspaceIndex(id);
      if (wi < 0) return "not-found";
      if (state.workspaces.length === 1) return "last-workspace";
      const workspace = state.workspaces[wi];
      for (const upload of workspace.uploads) clearTimer("upload", workspace.id, upload.id);
      for (const file of workspace.files) clearTimer("retry", workspace.id, file.id);
      for (const session of workspace.sessions) clearTimer("reply", workspace.id, session.id);
      const wasActive = state.activeWorkspaceId === id;
      setState("workspaces", (items) => items.filter((item) => item.id !== id));
      if (wasActive)
        setState(
          "activeWorkspaceId",
          state.workspaces[Math.min(wi, state.workspaces.length - 1)].id,
        );
      setState("activeReference", null);
      return "deleted";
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
      if (!workspace || !client.createSession) return null;
      try {
        const detail = await client.createSession({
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
    async renameSession(id, title) {
      const value = validName(title, 80);
      if (value === "") return "empty-name";
      if (!value) return "name-too-long";
      const wi = workspaceIndex(state.activeWorkspaceId);
      const si =
        wi < 0 ? -1 : state.workspaces[wi].sessions.findIndex((session) => session.id === id);
      if (si < 0 || !client.renameSession) return "not-found";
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
      if (si < 0 || !client.deleteSession) return false;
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
    setWorkspaceView(view) {
      setState("workspaceView", view);
    },
    setDraft(text) {
      const indexes = activeIndexes();
      if (indexes) setState("workspaces", indexes.wi, "sessions", indexes.si, "draft", text);
    },
    toggleFileReference(fileId) {
      const workspace = activeWorkspace();
      if (!workspace) return false;
      const file = workspace.files.find((item) => item.id === fileId);
      if (file?.status !== "ready") return false;
      const wi = workspaceIndex(workspace.id);
      setState("workspaces", wi, "referencedFileIds", (ids) =>
        ids.includes(fileId) ? ids.filter((id) => id !== fileId) : [...ids, fileId],
      );
      return true;
    },
    documentStatus,
    loadDocument(fileId) {
      const existing = documentRequests.get(fileId);
      if (existing) return existing;
      const workspace = activeWorkspace();
      const wi = workspace ? workspaceIndex(workspace.id) : -1;
      const file =
        wi < 0 ? undefined : state.workspaces[wi].files.find((item) => item.id === fileId);
      if (!file?.backendDocumentId) return Promise.resolve(false);
      if (file.document?.sections.length) {
        documentStates.set(fileId, "loaded");
        return Promise.resolve(true);
      }
      documentStates.set(fileId, "loading");
      const request = client
        .fetchDocument(file.backendDocumentId)
        .then((document: DocumentResponse) => {
          const currentWi = workspaceIndex(workspace?.id ?? "");
          const currentFi =
            currentWi < 0
              ? -1
              : state.workspaces[currentWi].files.findIndex((item) => item.id === fileId);
          if (currentFi < 0) return false;
          setState("workspaces", currentWi, "files", currentFi, "document", {
            sections: document.sections,
          });
          documentStates.set(fileId, "loaded");
          return true;
        })
        .catch(() => {
          documentStates.set(fileId, "failed");
          return false;
        })
        .finally(() => documentRequests.delete(fileId));
      documentRequests.set(fileId, request);
      return request;
    },
    async sendMessage() {
      const indexes = activeIndexes();
      if (!indexes || !client.streamChat) return false;
      const session = state.workspaces[indexes.wi].sessions[indexes.si];
      const prompt = session.draft.trim();
      if (!prompt || session.responseStatus === "responding") return false;
      const workspaceId = state.workspaces[indexes.wi].id;
      const sessionId = session.id;
      const documentIds = [
        ...new Set(
          state.workspaces[indexes.wi].files
            .filter(
              (file) =>
                state.workspaces[indexes.wi].referencedFileIds.includes(file.id) &&
                file.status === "ready" &&
                file.backendDocumentId,
            )
            .map((file) => file.backendDocumentId as string),
        ),
      ];
      if (!documentIds.length) {
        setState(
          "workspaces",
          indexes.wi,
          "sessions",
          indexes.si,
          "responseError",
          "请选择至少一个已就绪文档。",
        );
        return false;
      }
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
          { message: prompt, document_ids: documentIds },
          {
            start: () => undefined,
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
              const mapped = mapResponse(response, workspaceId, documentIds);
              if (!active || !mapped) return;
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
        if (active)
          setState("workspaces", active.wi, "sessions", active.si, "responseStatus", "idle");
        return completed;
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
      const workspace = activeWorkspace();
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
      if (!workspace || !upload || upload.status === "indexed") return false;
      clearTimer("upload", workspace.id, id);
      clearTimer("upload-step", workspace.id, id);
      const wi = workspaceIndex(workspace.id);
      setState("workspaces", wi, "uploads", (uploads) => uploads.filter((item) => item.id !== id));
      return true;
    },
    updateUploadMetadata(id, patch) {
      const workspace = activeWorkspace();
      const wi = workspace ? workspaceIndex(workspace.id) : -1;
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
      const wi = workspace ? workspaceIndex(workspace.id) : -1;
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
      if (fi < 0 || !workspace) return false;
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
    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      documentRequests.clear();
      documentStates.clear();
    },
  };
  async function initializeSessions(): Promise<void> {
    const workspace = state.workspaces[0];
    if (!workspace || workspace.sessions.length || !client.listSessions || !client.createSession)
      return;
    try {
      const summaries = await client.listSessions();
      const details = summaries.length
        ? await Promise.all(summaries.map((summary) => client.fetchSession?.(summary.id)))
        : [await client.createSession({ workflow_id: "blank" })];
      const valid = details.filter((detail): detail is SessionDetail => Boolean(detail));
      if (!valid.length) return;
      const wi = workspaceIndex(workspace.id);
      if (wi < 0) return;
      setState(
        "workspaces",
        wi,
        "sessions",
        valid.map((detail) => mapSession(detail, state.workspaces[wi])),
      );
      setState("workspaces", wi, "activeSessionId", valid[0].id);
      setState("workspaces", wi, "sessionStatus", "idle");
    } catch (error) {
      const wi = workspaceIndex(workspace.id);
      if (wi >= 0) {
        setState("workspaces", wi, "sessionStatus", "error");
        setState(
          "workspaces",
          wi,
          "sessionError",
          error instanceof Error ? error.message : "加载会话失败。",
        );
      }
    }
  }
  return controller;
}
