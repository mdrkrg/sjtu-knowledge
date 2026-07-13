import { createMemo } from "solid-js";
import { createStore } from "solid-js/store";
import { type ChatResponse, type DocumentResponse, fetchDocument, postChat } from "./api";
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
  postChat(request: { message: string; document_ids: string[] }): Promise<ChatResponse>;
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
  selectSession(id: SessionId): boolean;
  createSession(workflowId: WorkflowId): SessionId;
  renameSession(
    id: SessionId,
    title: string,
  ): "renamed" | "empty-name" | "name-too-long" | "not-found";
  deleteSession(id: SessionId): boolean;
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
const starterMessages: Partial<Record<WorkflowId, string>> = {
  quiz: "Quiz 生成已就绪。输入知识范围、题量和题型，我会生成带答案与引用的测验。",
  cheatsheet: "Cheatsheet 已就绪。输入主题或时间范围，我会生成一页式重点摘要并附引用。",
  "crash-course": "速通计划已就绪。输入可用时间和目标，我会按优先级生成学习路径。",
};

export function createWorkspaceController(
  seed = createMockWorkspaceState(),
  client: WorkspaceApiClient = { fetchDocument, postChat },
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
    selectSession(id) {
      const wi = workspaceIndex(state.activeWorkspaceId);
      const si =
        wi < 0 ? -1 : state.workspaces[wi].sessions.findIndex((session) => session.id === id);
      if (si < 0) return false;
      setState("workspaces", wi, "activeSessionId", id);
      setState("activeReference", null);
      return true;
    },
    createSession(workflowId) {
      const workspace = activeWorkspace();
      if (!workspace) throw new Error("No active workspace");
      const base = labels[workflowId];
      let title = base;
      let suffix = 2;
      while (workspace.sessions.some((session) => session.title === title))
        title = `${base} ${suffix++}`;
      const id = `session-${sessionCounter++}`;
      const starter = starterMessages[workflowId];
      const messages = starter
        ? [
            {
              id: `message-${messageCounter++}`,
              role: "assistant" as const,
              content: [{ type: "text" as const, text: starter }],
            },
          ]
        : [];
      const wi = workspaceIndex(workspace.id);
      setState("workspaces", wi, "sessions", workspace.sessions.length, {
        id,
        workspaceId: workspace.id,
        title,
        workflowId,
        messages,
        draft: "",
        responseStatus: "idle",
        responseError: null,
      });
      setState("workspaces", wi, "activeSessionId", id);
      setState("activeReference", null);
      return id;
    },
    renameSession(id, title) {
      const indexes = activeIndexes();
      if (!indexes) return "not-found";
      const si = state.workspaces[indexes.wi].sessions.findIndex((session) => session.id === id);
      if (si < 0) return "not-found";
      const value = validName(title, 80);
      if (value === "") return "empty-name";
      if (!value) return "name-too-long";
      setState("workspaces", indexes.wi, "sessions", si, "title", value);
      return "renamed";
    },
    deleteSession(id) {
      const indexes = activeIndexes();
      if (!indexes) return false;
      const workspace = state.workspaces[indexes.wi];
      const si = workspace.sessions.findIndex((session) => session.id === id);
      if (si < 0) return false;
      clearTimer("reply", workspace.id, id);
      const wasActive = workspace.activeSessionId === id;
      setState("workspaces", indexes.wi, "sessions", (items) =>
        items.filter((session) => session.id !== id),
      );
      if (wasActive) {
        const sessions = state.workspaces[indexes.wi].sessions;
        setState(
          "workspaces",
          indexes.wi,
          "activeSessionId",
          sessions[Math.min(si, sessions.length - 1)]?.id ?? null,
        );
      }
      if (state.activeReference?.sessionId === id) setState("activeReference", null);
      return true;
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
      if (!indexes) return false;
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
      setState("workspaces", indexes.wi, "sessions", indexes.si, "messages", (messages) => [
        ...messages,
        {
          id: `message-${messageCounter++}`,
          role: "user" as const,
          content: [{ type: "text" as const, text: prompt }],
        },
      ]);
      setState("workspaces", indexes.wi, "sessions", indexes.si, "draft", "");
      setState("workspaces", indexes.wi, "sessions", indexes.si, "responseError", null);
      if (!documentIds.length) {
        setState(
          "workspaces",
          indexes.wi,
          "sessions",
          indexes.si,
          "responseError",
          "回答生成失败，请重试。",
        );
        return false;
      }
      setState("workspaces", indexes.wi, "sessions", indexes.si, "responseStatus", "responding");
      try {
        const mapped = mapResponse(
          await client.postChat({ message: prompt, document_ids: documentIds }),
          workspaceId,
          documentIds,
        );
        const wi = workspaceIndex(workspaceId);
        const si =
          wi < 0 ? -1 : state.workspaces[wi].sessions.findIndex((item) => item.id === sessionId);
        if (wi < 0 || si < 0 || !mapped) throw new Error("Invalid chat response");
        setState("workspaces", wi, "sessions", si, "messages", (messages) => [
          ...messages,
          {
            id: `message-${messageCounter++}`,
            role: "assistant" as const,
            content: mapped.content,
            references: mapped.references,
          },
        ]);
        setState("workspaces", wi, "sessions", si, "responseStatus", "idle");
        setState("workspaces", wi, "sessions", si, "responseError", null);
        return true;
      } catch {
        const wi = workspaceIndex(workspaceId);
        const si =
          wi < 0 ? -1 : state.workspaces[wi].sessions.findIndex((item) => item.id === sessionId);
        if (wi >= 0 && si >= 0) {
          setState("workspaces", wi, "sessions", si, "responseStatus", "idle");
          setState("workspaces", wi, "sessions", si, "responseError", "回答生成失败，请重试。");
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
  return controller;
}
