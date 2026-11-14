import { createMemo } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import type { KnowledgeFileStatus } from "@/shared/contracts";
import * as backend from "./api";
import { WorkspaceRequestError } from "./api";
import { citationDocumentIds, deriveCitationPoints, locateCitationSpans } from "./citationPoints";
import { workflowLabel } from "./labels";
import type { FileAsset, Session, WorkspaceId } from "./model";
import {
  emptyWorkspace,
  initialWorkspaceState,
  mapSessionDetail,
  mapSessionMessage,
  mapSessionSummary,
  mapWorkspaceCard,
} from "./workspaceControllerMappers";
import type { WorkspaceApiClient, WorkspaceController } from "./workspaceControllerTypes";

export function createWorkspaceController(
  seed = initialWorkspaceState(),
  client: WorkspaceApiClient = backend,
): WorkspaceController {
  const [state, setState] = createStore(seed);
  const requests = new Map<string, Promise<boolean>>();
  const historicalRequests = new Map<string, Promise<boolean>>();
  let streamingMessageSequence = 0;
  let sessionSelectionGeneration = 0;
  const streamResources = new Map<
    string,
    { workspaceId: string; generation: number; controller: AbortController }
  >();
  const turnRecoveryResources = new Map<
    string,
    {
      workspaceId: string;
      generation: number;
      turnId: string;
      controller: AbortController;
      attempt: number;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  let workspaceLoadGeneration = 0;
  const fileRefreshes = new Map<string, { generation: number; promise: Promise<boolean> }>();
  const deletedSessionIds = new Map<string, Set<string>>();
  const index = (id: string) => state.workspaces.findIndex((workspace) => workspace.id === id);
  let disposed = false;
  type UploadResource = {
    workspaceId: string;
    generation: number;
    file: File;
    controller?: AbortController;
    cancelled: boolean;
    resolve: () => void;
  };
  const uploadResources = new Map<string, UploadResource>();
  const uploadQueue: string[] = [];
  let activeUploads = 0;
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  let statusRoundRunning = false;
  let statusFailureCount = 0;
  let statusUnchangedSince = Date.now();
  const isTerminal = (status: FileAsset["parseStatus"]) =>
    status === "completed" || status === "failed" || status === "cancelled";
  const isReady = (file: FileAsset) =>
    file.parseStatus === "completed" && file.enableStatus === "enabled";
  const patchFile = (workspaceId: string, id: string, patch: Partial<FileAsset>) => {
    const wi = index(workspaceId);
    if (wi >= 0)
      setState("workspaces", wi, "files", (items) =>
        items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
  };
  const currentFile = (workspaceId: string, id: string) =>
    state.workspaces[index(workspaceId)]?.files.find((item) => item.id === id);
  const selectionStorageKey = (workspaceId: string) =>
    state.user ? `sjtu-knowledge:retrieval:${state.user.id}:${workspaceId}` : null;
  const readSelections = (workspaceId: string): Record<string, boolean> => {
    const key = selectionStorageKey(workspaceId);
    if (!key || typeof localStorage === "undefined") return {};
    try {
      const value: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
      return value && typeof value === "object" ? (value as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  };
  const persistSelections = (workspaceId: string) => {
    const key = selectionStorageKey(workspaceId);
    const workspace = state.workspaces[index(workspaceId)];
    if (!key || !workspace || typeof localStorage === "undefined") return;
    const selections = Object.fromEntries(
      workspace.files
        .filter((file) => file.backendDocumentId && isReady(file))
        .map((file) => [file.backendDocumentId as string, file.retrievalSelected]),
    );
    localStorage.setItem(key, JSON.stringify(selections));
  };
  const applyFileStatus = (workspaceId: string, id: string, status: KnowledgeFileStatus) => {
    const file = currentFile(workspaceId, id);
    if (!file) return false;
    const changed =
      file.parseStatus !== status.parseStatus ||
      file.enableStatus !== status.enableStatus ||
      file.currentStage !== (status.currentStage ?? file.currentStage);
    const ready = status.parseStatus === "completed" && status.enableStatus === "enabled";
    patchFile(workspaceId, id, {
      parseStatus: status.parseStatus,
      enableStatus: status.enableStatus,
      status: ready
        ? "ready"
        : status.parseStatus === "failed" || status.parseStatus === "cancelled"
          ? "failed"
          : "processing",
      retrievalSelected: ready
        ? file.retrievalSelected
        : status.parseStatus !== "failed" && status.parseStatus !== "cancelled",
      errorMessage: status.errorMessage,
      syncError: "",
      updatedAt: status.updatedAt,
      processedAt: status.processedAt,
      currentStage: status.currentStage ?? file.currentStage,
      currentAttempt: status.currentAttempt ?? file.currentAttempt,
      trace: status.trace ?? file.trace,
    });
    return changed;
  };
  const clearStatusScheduler = () => {
    clearTimeout(statusTimer);
    statusTimer = undefined;
    statusRoundRunning = false;
  };
  const statusDelay = () => {
    if (statusFailureCount > 0) {
      const delays = [2_000, 5_000, 10_000, 30_000] as const;
      return delays[Math.min(delays.length - 1, statusFailureCount - 1)] ?? 30_000;
    }
    const unchangedFor = Date.now() - statusUnchangedSince;
    return unchangedFor >= 120_000 ? 10_000 : unchangedFor >= 30_000 ? 5_000 : 2_000;
  };
  const runStatusRound = async (workspaceId: string, generation: number): Promise<void> => {
    if (
      statusRoundRunning ||
      !isCurrentLoad(workspaceId, generation) ||
      (typeof document !== "undefined" && document.hidden)
    )
      return;
    const files = (state.workspaces[index(workspaceId)]?.files ?? []).filter(
      (file) => file.backendDocumentId && !file.deleting && !isTerminal(file.parseStatus),
    );
    if (files.length === 0) return;
    statusRoundRunning = true;
    let cursor = 0;
    let changed = false;
    let failed = false;
    const worker = async () => {
      while (cursor < files.length) {
        const file = files[cursor++];
        if (!file?.backendDocumentId) continue;
        try {
          const status = await client.getKnowledgeFileStatus(
            workspaceId,
            file.knowledgeBaseId,
            file.backendDocumentId,
          );
          if (!isCurrentLoad(workspaceId, generation)) return;
          changed = applyFileStatus(workspaceId, file.id, status) || changed;
          if (isTerminal(status.parseStatus)) void refreshFilesFor(workspaceId, generation);
        } catch (error) {
          if (!isCurrentLoad(workspaceId, generation)) return;
          if (error instanceof WorkspaceRequestError && error.status === 404) {
            setState("workspaces", index(workspaceId), "files", (items) =>
              items.filter((item) => item.id !== file.id),
            );
            setState("workspaces", index(workspaceId), "fileError", `${file.name} 已不存在`);
            void refreshFilesFor(workspaceId, generation);
          } else {
            failed = true;
            patchFile(workspaceId, file.id, { syncError: "状态暂无法同步" });
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, files.length) }, worker));
    statusRoundRunning = false;
    if (!isCurrentLoad(workspaceId, generation)) return;
    statusFailureCount = failed ? statusFailureCount + 1 : 0;
    if (changed || !failed) statusUnchangedSince = changed ? Date.now() : statusUnchangedSince;
    const remaining = state.workspaces[index(workspaceId)]?.files.some(
      (file) => file.backendDocumentId && !isTerminal(file.parseStatus),
    );
    if (remaining)
      statusTimer = setTimeout(() => void runStatusRound(workspaceId, generation), statusDelay());
  };
  const startStatusScheduler = async (workspaceId: string, generation: number) => {
    clearStatusScheduler();
    statusFailureCount = 0;
    statusUnchangedSince = Date.now();
    await runStatusRound(workspaceId, generation);
  };
  const cancelUpload = (id: string) => {
    const resource = uploadResources.get(id);
    if (!resource) return;
    resource.cancelled = true;
    resource.controller?.abort();
    const queued = uploadQueue.indexOf(id);
    if (queued >= 0) {
      uploadQueue.splice(queued, 1);
      uploadResources.delete(id);
      resource.resolve();
    }
  };
  const cancelWorkspaceUploads = (workspaceId: string) => {
    for (const [id, resource] of uploadResources)
      if (resource.workspaceId === workspaceId) cancelUpload(id);
  };
  const cancelKnowledgeBaseUploads = (workspaceId: string, knowledgeBaseId: string) => {
    for (const [id, resource] of uploadResources) {
      const file = currentFile(workspaceId, id);
      if (resource.workspaceId === workspaceId && file?.knowledgeBaseId === knowledgeBaseId)
        cancelUpload(id);
    }
  };
  const cancelWorkspaceStreams = (workspaceId: string) => {
    for (const [sessionId, resource] of streamResources)
      if (resource.workspaceId === workspaceId) {
        resource.controller.abort();
        streamResources.delete(sessionId);
      }
    for (const [sessionId, resource] of turnRecoveryResources)
      if (resource.workspaceId === workspaceId) {
        if (resource.timer) clearTimeout(resource.timer);
        resource.controller.abort();
        turnRecoveryResources.delete(sessionId);
      }
  };
  const activeWorkspace = createMemo(() =>
    state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId),
  );
  const activeSession = createMemo(() =>
    activeWorkspace()?.sessions.find(
      (session) => session.id === activeWorkspace()?.activeSessionId,
    ),
  );
  const canWrite = () => ["owner", "admin", "contributor"].includes(activeWorkspace()?.role ?? "");
  const canUseSessions = () => Boolean(activeWorkspace());
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) clearStatusScheduler();
      else if (state.activeWorkspaceId)
        void startStatusScheduler(state.activeWorkspaceId, workspaceLoadGeneration);
    });
  const filesFor = (workspaceId: string) =>
    state.workspaces.find((workspace) => workspace.id === workspaceId)?.files ?? [];
  const mapMessage = (workspaceId: string, message: Parameters<typeof mapSessionMessage>[1]) =>
    mapSessionMessage(filesFor(workspaceId), message);
  const mapSession = (detail: Parameters<typeof mapSessionDetail>[0]): Session =>
    mapSessionDetail(detail, filesFor(detail.workspace_id));
  const applyCitationPoints = (workspaceId: string, sessionId: string): void => {
    const wi = index(workspaceId);
    const files = state.workspaces[wi]?.files;
    if (wi < 0 || !files) return;
    setState("workspaces", wi, "sessions", (sessions) =>
      sessions.map((session) =>
        session.id === sessionId
          ? {
              ...session,
              messages: session.messages.map((message) => deriveCitationPoints(message, files)),
            }
          : session,
      ),
    );
    const active = state.activeReference;
    if (active?.workspaceId !== workspaceId || active.sessionId !== sessionId) return;
    const refreshed = state.workspaces[wi]?.sessions
      .find((session) => session.id === sessionId)
      ?.messages.find((message) => message.id === active.messageId)
      ?.content.flatMap((part) => (part.type === "claim" ? part.citations : []))
      .find((point) => {
        if (point.key === active.citation.key) return true;
        if (!active.citation.referenceIds.every((id) => point.referenceIds.includes(id)))
          return false;
        const activeSpan = active.citation.spans[active.spanIndex] ?? active.citation.spans[0];
        if (!activeSpan) return true;
        return point.spans.some(
          (span) =>
            span.documentId === activeSpan.documentId &&
            span.sectionId === activeSpan.sectionId &&
            span.rendered.start <= activeSpan.rendered.start &&
            span.rendered.end >= activeSpan.rendered.end,
        );
      });
    if (refreshed)
      setState("activeReference", {
        ...active,
        citation: refreshed,
        spanIndex: 0,
        documentView: active.documentView,
      });
  };
  const hydrateCitationPoints = async (
    workspaceId: string,
    sessionId: string,
    generation: number,
  ): Promise<void> => {
    applyCitationPoints(workspaceId, sessionId);
    const session = state.workspaces[index(workspaceId)]?.sessions.find(
      (item) => item.id === sessionId,
    );
    if (!session) return;
    if (session.messages.every((message) => citationDocumentIds(message).length === 0)) return;
    const fileIds = new Set(
      session.messages.flatMap(citationDocumentIds).flatMap((documentId) => {
        const file = filesFor(workspaceId).find(
          (candidate) => candidate.backendDocumentId === documentId || candidate.id === documentId,
        );
        return file ? [file.id] : [];
      }),
    );
    await Promise.all([...fileIds].map((fileId) => controller.loadDocument(fileId)));
    if (isCurrentLoad(workspaceId, generation)) applyCitationPoints(workspaceId, sessionId);
  };
  const loadPreviousCitationDocument = (
    workspaceId: string,
    sessionId: string,
    messageId: string,
    citationKey: string,
    spanIndex: number,
  ): Promise<boolean> => {
    const wi = index(workspaceId);
    const workspace = state.workspaces[wi];
    const active = state.activeReference;
    const citation = active?.citation;
    const span = citation?.spans[spanIndex];
    if (!workspace || !active || !citation || !span) return Promise.resolve(false);
    const file = workspace.files.find(
      (candidate) =>
        candidate.backendDocumentId === span.documentId || candidate.id === span.documentId,
    );
    const current = file?.document;
    if (
      !file?.backendDocumentId ||
      !current ||
      !Number.isSafeInteger(span.parseAttempt) ||
      span.parseAttempt <= 0 ||
      span.parseAttempt >= current.parseAttempt
    )
      return Promise.resolve(false);
    const locations = locateCitationSpans({ ...citation, spans: [span] }, workspace.files);
    if (locations.invalid.length === 0 || locations.schemaMismatch.length > 0)
      return Promise.resolve(false);
    const attempt = span.parseAttempt;
    if (file.historicalDocuments?.[attempt]) return Promise.resolve(true);
    const requestKey = `${workspaceId}:${file.id}:${attempt}`;
    const existing = historicalRequests.get(requestKey);
    if (existing) return existing;
    const request = client
      .fetchDocument(workspaceId, file.backendDocumentId, attempt)
      .then(
        (document) => {
          if (
            disposed ||
            state.activeWorkspaceId !== workspaceId ||
            document.parseAttempt !== attempt
          )
            return false;
          setState("workspaces", wi, "files", (items) =>
            items.map((item) =>
              item.id === file.id
                ? {
                    ...item,
                    historicalDocuments: {
                      ...item.historicalDocuments,
                      [attempt]: {
                        parseAttempt: document.parseAttempt,
                        revision: document.revision,
                        sections: document.sections,
                      },
                    },
                  }
                : item,
            ),
          );
          applyCitationPoints(workspaceId, sessionId);
          const latest = state.activeReference;
          if (
            latest?.workspaceId === workspaceId &&
            latest.sessionId === sessionId &&
            latest.messageId === messageId &&
            latest.citation.key === citationKey &&
            latest.spanIndex === spanIndex &&
            latest.documentView === "auto"
          )
            setState("activeReference", "documentView", "historical");
          return true;
        },
        () => false,
      )
      .finally(() => historicalRequests.delete(requestKey));
    historicalRequests.set(requestKey, request);
    return request;
  };
  const isCurrentLoad = (workspaceId: string, generation: number) =>
    !disposed && state.activeWorkspaceId === workspaceId && workspaceLoadGeneration === generation;
  const cancelTurnRecovery = (sessionId: string) => {
    const resource = turnRecoveryResources.get(sessionId);
    if (!resource) return;
    if (resource.timer) clearTimeout(resource.timer);
    resource.controller.abort();
    turnRecoveryResources.delete(sessionId);
  };
  const ensureTurnRecovery = (workspaceId: string, sessionId: string, generation: number) => {
    const session = state.workspaces[index(workspaceId)]?.sessions.find(
      (item) => item.id === sessionId,
    );
    if (!session?.activeTurn || streamResources.has(sessionId)) {
      cancelTurnRecovery(sessionId);
      return;
    }
    const existing = turnRecoveryResources.get(sessionId);
    if (
      existing?.workspaceId === workspaceId &&
      existing.generation === generation &&
      existing.turnId === session.activeTurn.id
    )
      return;
    cancelTurnRecovery(sessionId);
    const resource: NonNullable<ReturnType<typeof turnRecoveryResources.get>> = {
      workspaceId,
      generation,
      turnId: session.activeTurn.id,
      controller: new AbortController(),
      attempt: 0,
    };
    turnRecoveryResources.set(sessionId, resource);
    const delays = [500, 1_000, 2_000, 5_000] as const;
    const schedule = () => {
      const delay = delays[Math.min(resource.attempt, delays.length - 1)] ?? 5_000;
      resource.timer = setTimeout(() => void poll(), delay);
    };
    const poll = async (): Promise<void> => {
      resource.timer = undefined;
      if (
        resource.controller.signal.aborted ||
        !isCurrentLoad(workspaceId, generation) ||
        turnRecoveryResources.get(sessionId) !== resource
      ) {
        cancelTurnRecovery(sessionId);
        return;
      }
      try {
        const detail = await client.fetchSession(sessionId, resource.controller.signal);
        if (
          resource.controller.signal.aborted ||
          !isCurrentLoad(workspaceId, generation) ||
          detail.workspace_id !== workspaceId ||
          turnRecoveryResources.get(sessionId) !== resource
        ) {
          cancelTurnRecovery(sessionId);
          return;
        }
        const wi = index(workspaceId);
        const current = state.workspaces[wi]?.sessions.find((item) => item.id === sessionId);
        if (!current) {
          cancelTurnRecovery(sessionId);
          return;
        }
        const mapped = mapSession(detail);
        setState("workspaces", wi, "sessions", (items) =>
          items.map((item) => (item.id === sessionId ? { ...mapped, draft: item.draft } : item)),
        );
        if (detail.active_turn) {
          resource.attempt += 1;
          schedule();
          return;
        }
        turnRecoveryResources.delete(sessionId);
        await hydrateCitationPoints(workspaceId, sessionId, generation);
      } catch {
        if (resource.controller.signal.aborted) return;
        resource.attempt += 1;
        schedule();
      }
    };
    schedule();
  };
  const loadWorkspaceData = async (workspaceId: string, generation: number) => {
    await loadFiles(workspaceId, generation);
    await Promise.all([loadSessions(workspaceId, generation), loadCards(workspaceId, generation)]);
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
      const previous = new Map(
        state.workspaces[wi]?.files.map((file) => [file.backendDocumentId, file]),
      );
      const storedSelections = readSelections(workspaceId);
      const catalogIds = new Set(catalog.files.map((file) => file.id));
      const persisted = catalog.files
        .filter((file) => kbIds.has(file.knowledgeBaseId))
        .map<FileAsset>((file) => {
          const existing = previous.get(file.id);
          const ready = file.parseStatus === "completed" && file.enableStatus === "enabled";
          return {
            id: existing?.id ?? file.id,
            backendDocumentId: file.id,
            retrievalSelected: ready
              ? (existing?.retrievalSelected ?? storedSelections[file.id] ?? true)
              : !isTerminal(file.parseStatus),
            name: file.name,
            kind: file.fileType || "File",
            sizeBytes: file.sizeBytes,
            category: "",
            path: file.filePath,
            tags: [],
            status: ready ? "ready" : isTerminal(file.parseStatus) ? "failed" : "processing",
            statusDetail: "",
            knowledgeBaseId: file.knowledgeBaseId,
            parseStatus: file.parseStatus,
            enableStatus: file.enableStatus,
            errorMessage: file.errorMessage,
            syncError: existing?.syncError ?? "",
            createdAt: file.createdAt,
            updatedAt: file.updatedAt,
            processedAt: file.processedAt,
            currentStage: file.currentStage ?? existing?.currentStage ?? null,
            currentAttempt: file.currentAttempt ?? existing?.currentAttempt ?? null,
            uploadState: "uploaded",
            deleting: existing?.deleting ?? false,
            ...(file.trace === undefined ? {} : { trace: file.trace }),
          };
        });
      const local = (state.workspaces[wi]?.files ?? []).filter(
        (file) => !file.backendDocumentId || !catalogIds.has(file.backendDocumentId),
      );
      setState("workspaces", wi, "knowledgeBases", catalog.knowledgeBases);
      setState("workspaces", wi, "files", [...local, ...persisted]);
      setState("workspaces", wi, "fileStatus", "idle");
      persistSelections(workspaceId);
      await startStatusScheduler(workspaceId, generation);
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
  const refreshFilesFor = (workspaceId: WorkspaceId, generation: number): Promise<boolean> => {
    if (!isCurrentLoad(workspaceId, generation)) return Promise.resolve(false);
    const current = fileRefreshes.get(workspaceId);
    if (current?.generation === generation) return current.promise;
    const promise = loadFiles(workspaceId, generation).finally(() => {
      if (fileRefreshes.get(workspaceId)?.promise === promise) fileRefreshes.delete(workspaceId);
    });
    fileRefreshes.set(workspaceId, { generation, promise });
    return promise;
  };
  const loadSessions = async (workspaceId: string, generation: number): Promise<boolean> => {
    const wi = index(workspaceId);
    if (wi < 0 || !isCurrentLoad(workspaceId, generation)) return false;
    setState("workspaces", wi, "sessionStatus", "loading");
    setState("workspaces", wi, "sessionError", null);
    try {
      const page = await client.listSessions(workspaceId);
      if (!isCurrentLoad(workspaceId, generation)) return false;
      const deletedIds = deletedSessionIds.get(workspaceId);
      const summaries = page.items.filter(
        (item) => item.workspace_id === workspaceId && !deletedIds?.has(item.id),
      );
      const sessions = summaries.map(mapSessionSummary);
      setState("workspaces", wi, "sessions", sessions);
      setState("workspaces", wi, "nextSessionCursor", page.next_cursor);
      const first = sessions[0];
      setState("workspaces", wi, "activeSessionId", first?.id ?? null);
      setState("workspaces", wi, "temporarySessionActive", !first);
      if (first) await controller.selectSession(first.id);
      if (!isCurrentLoad(workspaceId, generation)) return false;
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
      setState("workspaces", wi, "cards", cards.map(mapWorkspaceCard));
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
  const beginKnowledgeBaseMutation = (id: string | null) => {
    const workspace = activeWorkspace();
    if (
      disposed ||
      !workspace ||
      !canWrite() ||
      workspace.knowledgeBaseMutationStatus === "saving" ||
      (id !== null && !workspace.knowledgeBases.some((base) => base.id === id))
    )
      return;
    const workspaceId = workspace.id;
    const generation = workspaceLoadGeneration;
    const wi = index(workspaceId);
    setState("workspaces", wi, "knowledgeBaseMutationStatus", "saving");
    setState("workspaces", wi, "knowledgeBaseMutationId", id);
    setState("workspaces", wi, "knowledgeBaseError", null);
    return { workspaceId, generation, wi };
  };
  const finishKnowledgeBaseMutation = (
    workspaceId: string,
    generation: number,
    error?: unknown,
  ) => {
    if (!isCurrentLoad(workspaceId, generation)) return;
    const wi = index(workspaceId);
    if (!error && state.workspaces[wi]?.knowledgeBaseMutationStatus !== "saving") return;
    setState("workspaces", wi, "knowledgeBaseMutationStatus", error ? "error" : "idle");
    setState("workspaces", wi, "knowledgeBaseMutationId", null);
    setState(
      "workspaces",
      wi,
      "knowledgeBaseError",
      error ? (error instanceof Error ? error.message : "课程知识空间操作失败。") : null,
    );
  };
  const refreshWorkspaceDirectory = async (preferredWorkspaceId?: string): Promise<boolean> => {
    setState("workspaceStatus", "loading");
    setState("workspaceError", null);
    try {
      const bootstrap = await client.fetchWorkspaceBootstrap();
      if (disposed) return false;
      const ids = new Set(bootstrap.workspaces.map((item) => item.id));
      const target =
        (preferredWorkspaceId && ids.has(preferredWorkspaceId) ? preferredWorkspaceId : null) ??
        (state.activeWorkspaceId && ids.has(state.activeWorkspaceId)
          ? state.activeWorkspaceId
          : null) ??
        (bootstrap.activeWorkspaceId && ids.has(bootstrap.activeWorkspaceId)
          ? bootstrap.activeWorkspaceId
          : null) ??
        bootstrap.workspaces[0]?.id ??
        null;
      if (state.activeWorkspaceId) {
        cancelWorkspaceStreams(state.activeWorkspaceId);
        cancelWorkspaceUploads(state.activeWorkspaceId);
      }
      workspaceLoadGeneration += 1;
      sessionSelectionGeneration += 1;
      setState("user", bootstrap.user);
      setState("tenantRequired", bootstrap.tenantRequired);
      setState("canCreateWorkspace", bootstrap.canCreateWorkspace);
      setState("authMethod", bootstrap.authMethod);
      setState("workspaces", bootstrap.workspaces.map(emptyWorkspace));
      setState("activeWorkspaceId", target);
      setState("previewFileId", null);
      setState("activeReference", null);
      if (target) {
        await client.switchWorkspace(target);
        if (disposed) return false;
        await loadWorkspaceData(target, workspaceLoadGeneration);
      }
      setState("workspaceStatus", "idle");
      return true;
    } catch (error) {
      if (disposed) return false;
      setState("workspaceStatus", "error");
      setState("workspaceError", error instanceof Error ? error.message : "刷新知识空间失败。");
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
        setState("authMethod", bootstrap.authMethod);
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
        setState("workspaceError", error instanceof Error ? error.message : "加载知识空间失败。");
      }
    },
    async selectWorkspace(id) {
      if (id === state.activeWorkspaceId || state.workspaceStatus === "switching" || index(id) < 0)
        return false;
      const previousWorkspaceId = state.activeWorkspaceId;
      if (previousWorkspaceId) {
        cancelWorkspaceStreams(previousWorkspaceId);
        cancelWorkspaceUploads(previousWorkspaceId);
        sessionSelectionGeneration += 1;
        workspaceLoadGeneration += 1;
      }
      setState("workspaceStatus", "switching");
      setState("workspaceError", null);
      try {
        await client.switchWorkspace(id);
        if (disposed) return false;
        const previousWorkspaceIndex = previousWorkspaceId ? index(previousWorkspaceId) : -1;
        if (previousWorkspaceIndex >= 0) {
          setState("workspaces", previousWorkspaceIndex, "temporaryDraft", "");
          setState("workspaces", previousWorkspaceIndex, "temporarySessionActive", false);
        }
        setState("activeWorkspaceId", id);
        setState("previewFileId", null);
        setState("activeReference", null);
        const wi = index(id);
        setState("workspaces", wi, "files", []);
        setState("workspaces", wi, "knowledgeBases", []);
        setState("workspaces", wi, "sessions", []);
        setState("workspaces", wi, "activeSessionId", null);
        setState("workspaces", wi, "temporaryDraft", "");
        setState("workspaces", wi, "temporarySessionActive", false);
        setState("workspaces", wi, "deletingSessionIds", []);
        setState("workspaces", wi, "nextSessionCursor", null);
        setState("workspaces", wi, "cards", []);
        setState("workspaceStatus", "idle");
        await loadWorkspaceData(id, ++workspaceLoadGeneration);
        return true;
      } catch (error) {
        if (disposed) return false;
        setState("workspaceStatus", "error");
        setState("workspaceError", error instanceof Error ? error.message : "切换知识空间失败。");
        return false;
      }
    },
    refreshWorkspaceDirectory,
    refreshFiles: () =>
      state.activeWorkspaceId
        ? refreshFilesFor(state.activeWorkspaceId, workspaceLoadGeneration)
        : Promise.resolve(false),
    loadCards,
    activateTemporarySession() {
      const workspace = activeWorkspace();
      if (!workspace || !canUseSessions()) return false;
      sessionSelectionGeneration += 1;
      const wi = index(workspace.id);
      setState("workspaces", wi, "activeSessionId", null);
      setState("workspaces", wi, "temporarySessionActive", true);
      setState("activeReference", null);
      return true;
    },
    isSessionDeleting(id) {
      return activeWorkspace()?.deletingSessionIds.includes(id) ?? false;
    },
    async selectSession(id) {
      const workspace = activeWorkspace();
      const session = workspace?.sessions.find((item) => item.id === id);
      if (!workspace || !session || workspace.deletingSessionIds.includes(id)) return false;
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      const selectionGeneration = ++sessionSelectionGeneration;
      setState("workspaces", index(workspaceId), "activeSessionId", id);
      setState("workspaces", index(workspaceId), "temporarySessionActive", false);
      if (session.messagesLoaded) {
        setState("activeReference", null);
        ensureTurnRecovery(workspaceId, id, generation);
        await hydrateCitationPoints(workspaceId, id, generation);
        return true;
      }
      try {
        const detail = await client.fetchSession(id);
        if (
          selectionGeneration !== sessionSelectionGeneration ||
          !isCurrentLoad(workspaceId, generation) ||
          detail.workspace_id !== workspaceId ||
          !state.workspaces[index(workspaceId)]?.sessions.some((item) => item.id === id)
        )
          return false;
        const mapped = mapSession(detail);
        setState("workspaces", index(workspaceId), "sessions", (items) =>
          items.map((item) => (item.id === id ? { ...mapped, draft: item.draft } : item)),
        );
        ensureTurnRecovery(workspaceId, id, generation);
        await hydrateCitationPoints(workspaceId, id, generation);
        return (
          selectionGeneration === sessionSelectionGeneration &&
          isCurrentLoad(workspaceId, generation)
        );
      } catch (error) {
        if (
          selectionGeneration === sessionSelectionGeneration &&
          isCurrentLoad(workspaceId, generation)
        )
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
      if (!workspace || !canUseSessions() || workspace.sessionStatus === "loading") return null;
      const workspaceId = workspace.id;
      const wi = index(workspaceId);
      setState("workspaces", wi, "sessionStatus", "loading");
      setState("workspaces", wi, "sessionError", null);
      try {
        const detail = await client.createSession({
          workspace_id: workspaceId,
          title: workflowLabel(workflowId),
          workflow_id: workflowId,
        });
        if (state.activeWorkspaceId !== workspaceId || detail.workspace_id !== workspaceId)
          return null;
        setState("workspaces", wi, "sessions", (items) => [...items, mapSession(detail)]);
        setState("workspaces", wi, "activeSessionId", detail.id);
        setState("workspaces", wi, "temporarySessionActive", false);
        setState("activeReference", null);
        await hydrateCitationPoints(workspaceId, detail.id, workspaceLoadGeneration);
        return detail.id;
      } catch (error) {
        if (state.activeWorkspaceId === workspaceId) {
          setState("workspaces", wi, "sessionStatus", "error");
          setState(
            "workspaces",
            wi,
            "sessionError",
            error instanceof Error ? error.message : "创建会话失败。",
          );
        }
        return null;
      } finally {
        if (
          state.activeWorkspaceId === workspaceId &&
          state.workspaces[wi]?.sessionStatus === "loading"
        )
          setState("workspaces", wi, "sessionStatus", "idle");
      }
    },
    async forkSession(id, messageId) {
      const workspace = activeWorkspace();
      const source = workspace?.sessions.find((item) => item.id === id);
      const sourceMessage = source?.messages.find((item) => item.id === messageId);
      if (!workspace || !source || !sourceMessage) return { status: "not-found" };
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      try {
        const detail = await client.forkSession(id, messageId);
        if (!isCurrentLoad(workspaceId, generation) || detail.workspace_id !== workspaceId)
          return { status: "failure" };
        const forked = mapSession(detail);
        if (sourceMessage.role === "user")
          forked.draft = sourceMessage.content.map((part) => part.text).join("");
        setState("workspaces", index(workspaceId), "sessions", (items) => [...items, forked]);
        setState("workspaces", index(workspaceId), "activeSessionId", detail.id);
        setState("workspaces", index(workspaceId), "temporarySessionActive", false);
        setState("workspaces", index(workspaceId), "sessionError", null);
        setState("activeReference", null);
        await hydrateCitationPoints(workspaceId, detail.id, generation);
        return { status: "success", sessionId: detail.id };
      } catch (error) {
        if (!isCurrentLoad(workspaceId, generation)) return { status: "failure" };
        const status =
          error instanceof WorkspaceRequestError && error.code === "SESSION_BUSY"
            ? "busy"
            : error instanceof WorkspaceRequestError && error.code === "SESSION_NOT_FOUND"
              ? "not-found"
              : "failure";
        setState(
          "workspaces",
          index(workspaceId),
          "sessionError",
          status === "busy" ? "请先停止生成，再重试 Fork。" : "创建 Fork 失败。",
        );
        return { status };
      }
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
      const workspace = activeWorkspace();
      if (!workspace) return { status: "not-found" };
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      if (
        !workspace.sessions.some((item) => item.id === id) ||
        workspace.deletingSessionIds.includes(id)
      )
        return { status: "not-found" };
      const deletingCurrent = workspace.activeSessionId === id && !workspace.temporarySessionActive;
      const navigationGeneration = sessionSelectionGeneration;
      const wi = index(workspaceId);
      setState("workspaces", wi, "deletingSessionIds", (ids) => [...ids, id]);
      try {
        await client.deleteSession(id);
      } catch (error) {
        if (isCurrentLoad(workspaceId, generation))
          setState("workspaces", wi, "deletingSessionIds", (ids) =>
            ids.filter((sessionId) => sessionId !== id),
          );
        const status =
          error instanceof WorkspaceRequestError && error.code === "SESSION_BUSY"
            ? "busy"
            : error instanceof WorkspaceRequestError && error.code === "SESSION_NOT_FOUND"
              ? "not-found"
              : "failure";
        return { status };
      }
      if (!isCurrentLoad(workspaceId, generation)) return { status: "failure" };
      streamResources.get(id)?.controller.abort();
      const workspaceDeletedIds = deletedSessionIds.get(workspaceId) ?? new Set<string>();
      workspaceDeletedIds.add(id);
      deletedSessionIds.set(workspaceId, workspaceDeletedIds);
      streamResources.delete(id);
      cancelTurnRecovery(id);
      setState("workspaces", wi, "sessions", (items) => items.filter((item) => item.id !== id));
      setState("workspaces", wi, "deletingSessionIds", (ids) =>
        ids.filter((sessionId) => sessionId !== id),
      );
      if (deletingCurrent && navigationGeneration === sessionSelectionGeneration) {
        sessionSelectionGeneration += 1;
        setState("workspaces", wi, "activeSessionId", null);
        setState("workspaces", wi, "temporarySessionActive", true);
        setState("workspaces", wi, "temporaryDraft", "");
        setState("activeReference", null);
      }
      return { status: "success" };
    },
    async createCardFromSelection(content, sessionId, messageId) {
      const workspace = activeWorkspace();
      if (!workspace || !content.trim()) return null;
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      try {
        const card = await client.createCard(workspaceId, content.trim(), sessionId, messageId);
        if (!isCurrentLoad(workspaceId, generation) || card.workspace_id !== workspaceId)
          return null;
        setState("workspaces", index(workspaceId), "cards", (cards) => [
          ...cards,
          mapWorkspaceCard(card),
        ]);
        return card.id;
      } catch (error) {
        if (isCurrentLoad(workspaceId, generation)) {
          setState("workspaces", index(workspaceId), "cardStatus", "error");
          setState(
            "workspaces",
            index(workspaceId),
            "cardError",
            error instanceof Error ? error.message : "创建卡片失败。",
          );
        }
        return null;
      }
    },
    async updateCard(cardId, content) {
      const workspace = activeWorkspace();
      if (!workspace || !content.trim()) return false;
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      if (!workspace.cards.some((card) => card.id === cardId)) return false;
      try {
        const card = await client.updateCard(workspaceId, cardId, content.trim());
        if (!isCurrentLoad(workspaceId, generation) || card.workspace_id !== workspaceId)
          return false;
        setState("workspaces", index(workspaceId), "cards", (cards) =>
          cards.map((item) => (item.id === cardId ? mapWorkspaceCard(card) : item)),
        );
        return true;
      } catch {
        return false;
      }
    },
    async deleteCard(cardId) {
      const workspace = activeWorkspace();
      if (!workspace?.cards.some((card) => card.id === cardId)) return false;
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      try {
        await client.deleteCard(workspaceId, cardId);
        if (!isCurrentLoad(workspaceId, generation)) return false;
        setState("workspaces", index(workspaceId), "cards", (cards) =>
          cards.filter((card) => card.id !== cardId),
        );
        return true;
      } catch {
        return false;
      }
    },
    async openCardSource(cardId) {
      const workspace = activeWorkspace();
      const card = workspace?.cards.find((item) => item.id === cardId);
      if (!workspace || !card || card.sourceStatus === "unavailable") return null;
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      const selectionGeneration = ++sessionSelectionGeneration;
      try {
        const source = await client.getCardSource(workspaceId, cardId);
        if (
          selectionGeneration !== sessionSelectionGeneration ||
          !isCurrentLoad(workspaceId, generation) ||
          source.session.workspace_id !== workspaceId ||
          !source.session.messages.items.some((message) => message.id === source.target_message_id)
        )
          return null;
        const mapped = mapSession(source.session);
        const wi = index(workspaceId);
        setState("workspaces", wi, "sessions", (sessions) => {
          const existing = sessions.find((session) => session.id === mapped.id);
          const sourceIds = new Set(mapped.messages.map((message) => message.id));
          const next = existing
            ? {
                ...mapped,
                messageCount: Math.max(mapped.messageCount, existing.messageCount),
                messages: [
                  ...mapped.messages,
                  ...existing.messages.filter((message) => !sourceIds.has(message.id)),
                ],
                activeTurn: existing.activeTurn,
                draft: existing.draft,
                responseStatus: existing.responseStatus,
                responseError: existing.responseError,
              }
            : mapped;
          return existing
            ? sessions.map((session) => (session.id === mapped.id ? next : session))
            : [...sessions, next];
        });
        setState("workspaces", wi, "activeSessionId", mapped.id);
        setState("workspaces", wi, "temporarySessionActive", false);
        setState("activeReference", null);
        await hydrateCitationPoints(workspaceId, mapped.id, generation);
        return selectionGeneration === sessionSelectionGeneration &&
          isCurrentLoad(workspaceId, generation)
          ? source.target_message_id
          : null;
      } catch (error) {
        if (
          isCurrentLoad(workspaceId, generation) &&
          error instanceof Error &&
          "code" in error &&
          error.code === "CARD_SOURCE_UNAVAILABLE"
        )
          setState("workspaces", index(workspaceId), "cards", (cards) =>
            cards.map((item) =>
              item.id === cardId ? { ...item, sourceStatus: "unavailable" } : item,
            ),
          );
        return null;
      }
    },
    async reorderCards(cardIds) {
      const workspace = activeWorkspace();
      if (!workspace) return false;
      const cards = await client.reorderCards(workspace.id, cardIds);
      if (cards.some((card) => card.workspace_id !== workspace.id)) return false;
      setState(
        "workspaces",
        index(workspace.id),
        "cards",
        reconcile(cards.map(mapWorkspaceCard), { key: "id" }),
      );
      return true;
    },
    setSidebarView: (view) => setState("sidebarView", view),
    setRightPaneView: (view) => setState("rightPaneView", view),
    setDraft: (text) => {
      const workspace = activeWorkspace();
      if (!workspace) return;
      const wi = index(workspace.id);
      if (workspace.temporarySessionActive) {
        setState("workspaces", wi, "temporaryDraft", text);
        return;
      }
      const session = activeSession();
      if (session)
        setState("workspaces", wi, "sessions", (items) =>
          items.map((item) => (item.id === session.id ? { ...item, draft: text } : item)),
        );
    },
    toggleFileRetrieval(fileId) {
      const workspace = activeWorkspace();
      const file = workspace?.files.find((item) => item.id === fileId);
      if (!workspace || !file || !isReady(file) || file.deleting) return false;
      patchFile(workspace.id, fileId, { retrievalSelected: !file.retrievalSelected });
      persistSelections(workspace.id);
      return true;
    },
    setFileRetrievalSelection(fileIds, selected) {
      const workspace = activeWorkspace();
      if (!workspace || fileIds.length === 0) return false;
      const ids = new Set(fileIds);
      const eligible = workspace.files.filter((file) => ids.has(file.id) && isReady(file));
      if (eligible.length === 0) return false;
      setState("workspaces", index(workspace.id), "files", (files) =>
        files.map((file) =>
          ids.has(file.id) && isReady(file) ? { ...file, retrievalSelected: selected } : file,
        ),
      );
      persistSelections(workspace.id);
      return true;
    },
    async selectFile(fileId) {
      const file = activeWorkspace()?.files.find((item) => item.id === fileId);
      if (!file?.backendDocumentId || file.deleting) return false;
      setState("previewFileId", fileId);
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
      if (!workspace || !file?.backendDocumentId || file.deleting) return Promise.resolve(false);
      if (file.document) return Promise.resolve(true);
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
                      document: {
                        parseAttempt: document.parseAttempt,
                        revision: document.revision,
                        sections: document.sections,
                      },
                      documentLoadStatus: "loaded" as const,
                    }
                  : item,
              ),
            );
            for (const session of state.workspaces[index(workspace.id)]?.sessions ?? []) {
              const requiresRegrouping = session.messages.some((message) =>
                message.references?.some(
                  (reference) =>
                    reference.version === 2 &&
                    reference.spans.some(
                      (span) =>
                        span.documentId === file.backendDocumentId || span.documentId === file.id,
                    ),
                ),
              );
              if (requiresRegrouping) applyCitationPoints(workspace.id, session.id);
            }
            const active = state.activeReference;
            if (active?.workspaceId === workspace.id) {
              const activeSpan = active.citation.spans[active.spanIndex];
              if (
                activeSpan &&
                (activeSpan.documentId === file.backendDocumentId ||
                  activeSpan.documentId === file.id)
              )
                void loadPreviousCitationDocument(
                  active.workspaceId,
                  active.sessionId,
                  active.messageId,
                  active.citation.key,
                  active.spanIndex,
                );
            }
            return true;
          },
          () => {
            if (state.activeWorkspaceId !== workspace.id) return false;
            setState("workspaces", index(workspace.id), "files", (items) =>
              items.map((item) =>
                item.id === fileId ? { ...item, documentLoadStatus: "failed" as const } : item,
              ),
            );
            return false;
          },
        )
        .finally(() => requests.delete(requestKey));
      requests.set(requestKey, request);
      return request;
    },
    async sendMessage() {
      const workspace = activeWorkspace();
      if (workspace?.temporarySessionActive) {
        const submittedDraft = workspace.temporaryDraft;
        if (!canUseSessions() || !submittedDraft.trim() || workspace.sessionStatus === "loading")
          return false;
        const workspaceId = workspace.id;
        const generation = workspaceLoadGeneration;
        const selectionGeneration = sessionSelectionGeneration;
        const wi = index(workspaceId);
        setState("workspaces", wi, "sessionStatus", "loading");
        setState("workspaces", wi, "sessionError", null);
        try {
          const detail = await client.createSession({
            workspace_id: workspaceId,
            title: workflowLabel("blank"),
            workflow_id: "blank",
          });
          if (
            !isCurrentLoad(workspaceId, generation) ||
            selectionGeneration !== sessionSelectionGeneration ||
            !state.workspaces[wi]?.temporarySessionActive ||
            detail.workspace_id !== workspaceId
          ) {
            if (isCurrentLoad(workspaceId, generation))
              setState("workspaces", wi, "sessionStatus", "idle");
            return false;
          }
          const created = mapSession(detail);
          created.draft = submittedDraft;
          setState("workspaces", wi, "sessions", (items) => [...items, created]);
          setState("workspaces", wi, "activeSessionId", detail.id);
          setState("workspaces", wi, "temporarySessionActive", false);
          setState("workspaces", wi, "temporaryDraft", "");
          setState("workspaces", wi, "sessionStatus", "idle");
          setState("activeReference", null);
          return controller.sendMessage();
        } catch (error) {
          if (isCurrentLoad(workspaceId, generation)) {
            setState("workspaces", wi, "sessionStatus", "error");
            setState(
              "workspaces",
              wi,
              "sessionError",
              error instanceof Error ? error.message : "创建会话失败。",
            );
          }
          return false;
        }
      }
      const session = activeSession();
      const submittedText = session?.draft.trim() ?? "";
      if (
        !workspace ||
        !session ||
        !canUseSessions() ||
        !submittedText ||
        session.activeTurn ||
        streamResources.has(session.id)
      )
        return false;
      const workspaceId = workspace.id;
      const sessionId = session.id;
      const knowledgeIds = [
        ...new Set(
          workspace.files
            .filter(
              (file) =>
                file.retrievalSelected &&
                file.parseStatus === "completed" &&
                file.enableStatus === "enabled" &&
                file.backendDocumentId,
            )
            .map((file) => file.backendDocumentId as string),
        ),
      ];
      const generation = workspaceLoadGeneration;
      const abortController = new AbortController();
      streamResources.set(sessionId, { workspaceId, generation, controller: abortController });
      const isValidStream = () =>
        isCurrentLoad(workspaceId, generation) &&
        streamResources.get(sessionId)?.controller === abortController &&
        Boolean(
          state.workspaces[index(workspaceId)]?.sessions.some((item) => item.id === sessionId),
        );
      const updateSession = (update: (item: Session) => Session) => {
        if (!isValidStream()) return;
        const workspaceIndex = index(workspaceId);
        setState("workspaces", workspaceIndex, "sessions", (sessions) =>
          sessions.map((item) => (item.id === sessionId ? update(item) : item)),
        );
      };
      let started = false;
      const requestSequence = ++streamingMessageSequence;
      const pendingUserMessageId = `pending-user-${sessionId}-${requestSequence}`;
      const streamingMessageId = `streaming-${sessionId}-${requestSequence}`;
      let streamError: Error | undefined;
      let completed = false;
      let citationHydration: Promise<void> = Promise.resolve();
      let pendingDelta = "";
      let deltaFrame: number | undefined;
      const cancelPendingDelta = () => {
        if (deltaFrame !== undefined) {
          if (typeof globalThis.cancelAnimationFrame === "function")
            globalThis.cancelAnimationFrame(deltaFrame);
          else clearTimeout(deltaFrame);
        }
        deltaFrame = undefined;
        pendingDelta = "";
      };
      const flushPendingDelta = () => {
        deltaFrame = undefined;
        const text = pendingDelta;
        pendingDelta = "";
        if (!text || completed) return;
        const workspaceIndex = index(workspaceId);
        const sessionIndex = state.workspaces[workspaceIndex]?.sessions.findIndex(
          (session) => session.id === sessionId,
        );
        const messageIndex =
          sessionIndex === undefined || sessionIndex < 0
            ? -1
            : (state.workspaces[workspaceIndex]?.sessions[sessionIndex]?.messages.findIndex(
                (message) => message.id === streamingMessageId,
              ) ?? -1);
        if (
          workspaceIndex < 0 ||
          sessionIndex === undefined ||
          sessionIndex < 0 ||
          messageIndex < 0
        )
          return;
        setState(
          "workspaces",
          workspaceIndex,
          "sessions",
          sessionIndex,
          "messages",
          messageIndex,
          "content",
          0,
          "text",
          (value: string) => value + text,
        );
      };
      const schedulePendingDelta = () => {
        if (deltaFrame !== undefined) return;
        if (typeof globalThis.requestAnimationFrame === "function") {
          deltaFrame = globalThis.requestAnimationFrame(flushPendingDelta);
          return;
        }
        deltaFrame = Number(setTimeout(flushPendingDelta, 16));
      };
      updateSession((item) => ({
        ...item,
        draft: "",
        responseError: null,
        responseStatus: "responding",
        messages: [
          ...item.messages,
          {
            id: pendingUserMessageId,
            role: "user" as const,
            deliveryState: "streaming" as const,
            content: [{ type: "text" as const, text: submittedText }],
          },
          {
            id: streamingMessageId,
            role: "assistant" as const,
            deliveryState: "streaming" as const,
            content: [{ type: "text" as const, text: "" }],
          },
        ],
      }));
      try {
        await client.streamChat(
          sessionId,
          { message: submittedText, knowledge_ids: knowledgeIds },
          {
            start: ({ turn_id, message_id }) => {
              if (!isValidStream()) return;
              started = true;
              updateSession((item) => ({
                ...item,
                activeTurn: { id: turn_id, status: "streaming" },
                messageCount: item.messageCount + 1,
                messages: item.messages.map((message) =>
                  message.id === pendingUserMessageId
                    ? { ...message, id: message_id, deliveryState: "complete" as const }
                    : message,
                ),
              }));
            },
            title: ({ title }) => updateSession((item) => ({ ...item, title })),
            delta: ({ text }) => {
              pendingDelta += text;
              schedulePendingDelta();
            },
            warning: () => {
              // The complete event carries the durable warning state; no transient duplicate is shown.
            },
            complete: (response) => {
              if (!isValidStream()) return;
              completed = true;
              cancelPendingDelta();
              updateSession((item) => {
                const hasResponse = item.messages.some((message) => message.id === response.id);
                const messages = item.messages.filter(
                  (message) =>
                    message.id !== streamingMessageId && message.id !== pendingUserMessageId,
                );
                return {
                  ...item,
                  activeTurn: null,
                  messageCount: hasResponse ? item.messageCount : item.messageCount + 1,
                  messages: hasResponse
                    ? messages
                    : [...messages, mapMessage(workspaceId, response)],
                };
              });
              citationHydration = hydrateCitationPoints(workspaceId, sessionId, generation);
            },
            error: ({ message }) => {
              if (isValidStream()) streamError = new Error(message || "发送消息失败。");
            },
          },
          crypto.randomUUID(),
          abortController.signal,
        );
        if (streamError) throw streamError;
        if (!completed) throw new Error("聊天流在完成前中断。");
        await citationHydration;
        return true;
      } catch (error) {
        cancelPendingDelta();
        if (isValidStream() && !(error instanceof DOMException && error.name === "AbortError"))
          updateSession((item) => ({
            ...item,
            activeTurn: null,
            draft: !started && !item.draft ? submittedText : item.draft,
            responseError: error instanceof Error ? error.message : "发送消息失败。",
            messages: item.messages.filter(
              (message) => message.id !== streamingMessageId && message.id !== pendingUserMessageId,
            ),
          }));
        return false;
      } finally {
        if (streamResources.get(sessionId)?.controller === abortController) {
          updateSession((item) => ({ ...item, responseStatus: "idle" }));
          streamResources.delete(sessionId);
        }
      }
    },
    activateReference(messageId, citation) {
      const workspace = activeWorkspace();
      const session = activeSession();
      const current = session?.messages
        .find((message) => message.id === messageId)
        ?.content.flatMap((part) => (part.type === "claim" ? part.citations : []))
        .find((point) => point.key === citation.key || point === citation);
      if (!workspace || !session || !current) return false;
      if (current.fileId) setState("previewFileId", current.fileId);
      else {
        const firstDocumentId = current.spans[0]?.documentId ?? current.legacyLocation?.documentId;
        const file = workspace.files.find(
          (candidate) =>
            candidate.backendDocumentId === firstDocumentId || candidate.id === firstDocumentId,
        );
        if (file) setState("previewFileId", file.id);
      }
      setState("activeReference", {
        workspaceId: workspace.id,
        sessionId: session.id,
        messageId,
        citation: current,
        spanIndex: 0,
        documentView: "auto",
      });
      void loadPreviousCitationDocument(workspace.id, session.id, messageId, current.key, 0);
      return true;
    },
    async selectReferenceSpan(spanIndex) {
      const active = state.activeReference;
      const workspace = activeWorkspace();
      const span = active?.citation.spans[spanIndex];
      if (!active || !workspace || !span) return false;
      const file = workspace.files.find(
        (candidate) =>
          candidate.backendDocumentId === span.documentId || candidate.id === span.documentId,
      );
      if (!file) return false;
      setState("activeReference", { ...active, spanIndex, documentView: "auto" });
      setState("previewFileId", file.id);
      if (!file.document) return controller.loadDocument(file.id);
      void loadPreviousCitationDocument(
        active.workspaceId,
        active.sessionId,
        active.messageId,
        active.citation.key,
        spanIndex,
      );
      return true;
    },
    setReferenceDocumentView(view) {
      if (state.activeReference) setState("activeReference", "documentView", view);
    },
    clearActiveReference: () => setState("activeReference", null),
    async uploadFiles(knowledgeBaseId, files) {
      const workspace = activeWorkspace();
      if (
        disposed ||
        !workspace ||
        !canWrite() ||
        files.length === 0 ||
        !workspace.knowledgeBases.some((base) => base.id === knowledgeBaseId)
      )
        return;
      const workspaceId = workspace.id;
      const generation = workspaceLoadGeneration;
      const existingIdentities = new Set(
        [...uploadResources.values()].map(
          ({ file }) => `${file.name}\u0000${file.size}\u0000${file.lastModified}`,
        ),
      );
      const accepted: Array<{ id: string; file: File; done: Promise<void> }> = [];
      const rows: FileAsset[] = [];
      for (const file of files) {
        const identity = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
        if (existingIdentities.has(identity)) continue;
        existingIdentities.add(identity);
        const id = crypto.randomUUID();
        let resolve!: () => void;
        const done = new Promise<void>((complete) => {
          resolve = complete;
        });
        uploadResources.set(id, {
          workspaceId,
          generation,
          file,
          cancelled: false,
          resolve,
        });
        uploadQueue.push(id);
        rows.push({
          id,
          name: file.name,
          kind: file.type || "文件",
          sizeBytes: file.size,
          category: "",
          path: "",
          tags: [],
          status: "processing",
          statusDetail: "等待上传",
          parseStatus: null,
          enableStatus: null,
          errorMessage: "",
          syncError: "",
          createdAt: new Date().toISOString(),
          updatedAt: "",
          processedAt: null,
          currentStage: null,
          currentAttempt: null,
          knowledgeBaseId,
          retrievalSelected: true,
          uploadState: "queued",
          deleting: false,
        });
        accepted.push({ id, file, done });
      }
      if (rows.length === 0) return;
      setState("workspaces", index(workspaceId), "files", (items) => [...rows, ...items]);
      const pump = () => {
        while (activeUploads < 3 && uploadQueue.length > 0) {
          const id = uploadQueue.shift();
          const resource = id ? uploadResources.get(id) : undefined;
          if (!id || !resource || resource.cancelled) continue;
          activeUploads += 1;
          resource.controller = new AbortController();
          patchFile(workspaceId, id, { uploadState: "uploading", statusDetail: "正在上传" });
          void client
            .uploadKnowledgeFile(
              workspaceId,
              currentFile(workspaceId, id)?.knowledgeBaseId ?? knowledgeBaseId,
              resource.file,
              resource.controller.signal,
            )
            .then(async (status) => {
              if (resource.cancelled || !isCurrentLoad(workspaceId, generation)) {
                await client.deleteKnowledgeFile(workspaceId, knowledgeBaseId, status.id);
                return;
              }
              patchFile(workspaceId, id, {
                backendDocumentId: status.id,
                uploadState: "uploaded",
                statusDetail: "处理中",
              });
              applyFileStatus(workspaceId, id, status);
              if (isTerminal(status.parseStatus)) await refreshFilesFor(workspaceId, generation);
              else void startStatusScheduler(workspaceId, generation);
            })
            .catch((error) => {
              if (resource.cancelled || !isCurrentLoad(workspaceId, generation)) return;
              patchFile(workspaceId, id, {
                uploadState: "failed",
                status: "failed",
                retrievalSelected: false,
                errorMessage: error instanceof Error ? error.message : "上传失败",
              });
            })
            .finally(() => {
              activeUploads -= 1;
              resource.controller = undefined;
              if (!resource.cancelled && currentFile(workspaceId, id)?.uploadState !== "failed")
                uploadResources.delete(id);
              resource.resolve();
              pump();
            });
        }
      };
      pump();
      await Promise.all(accepted.map(({ done }) => done));
    },
    async retryFile(id) {
      const workspace = activeWorkspace();
      const file = workspace?.files.find((item) => item.id === id);
      if (!workspace || !file || file.deleting || !canWrite()) return false;
      if (file.backendDocumentId && file.parseStatus === "failed") {
        try {
          patchFile(workspace.id, id, {
            parseStatus: "pending",
            status: "processing",
            retrievalSelected: true,
            errorMessage: "",
            syncError: "",
          });
          const status = await client.reparseKnowledgeFile(
            workspace.id,
            file.knowledgeBaseId,
            file.backendDocumentId,
          );
          applyFileStatus(workspace.id, id, status);
          void startStatusScheduler(workspace.id, workspaceLoadGeneration);
          return true;
        } catch (error) {
          patchFile(workspace.id, id, {
            parseStatus: "failed",
            status: "failed",
            retrievalSelected: false,
            errorMessage: error instanceof Error ? error.message : "重试失败",
          });
          return false;
        }
      }
      const resource = uploadResources.get(id);
      if (!resource || file.uploadState !== "failed") return false;
      const retryController = new AbortController();
      resource.cancelled = false;
      resource.controller = retryController;
      patchFile(workspace.id, id, {
        uploadState: "uploading",
        status: "processing",
        retrievalSelected: true,
        errorMessage: "",
      });
      try {
        const status = await client.uploadKnowledgeFile(
          workspace.id,
          file.knowledgeBaseId,
          resource.file,
          retryController.signal,
        );
        if (resource.cancelled || !isCurrentLoad(workspace.id, resource.generation)) {
          await client.deleteKnowledgeFile(workspace.id, file.knowledgeBaseId, status.id);
          return false;
        }
        patchFile(workspace.id, id, {
          backendDocumentId: status.id,
          uploadState: "uploaded",
        });
        applyFileStatus(workspace.id, id, status);
        uploadResources.delete(id);
        if (isTerminal(status.parseStatus))
          await refreshFilesFor(workspace.id, resource.generation);
        else void startStatusScheduler(workspace.id, resource.generation);
        return true;
      } catch (error) {
        if (!resource.cancelled)
          patchFile(workspace.id, id, {
            uploadState: "failed",
            status: "failed",
            retrievalSelected: false,
            errorMessage: error instanceof Error ? error.message : "上传失败",
          });
        return false;
      } finally {
        resource.controller = undefined;
      }
    },
    removeUpload(id) {
      const workspace = activeWorkspace();
      const file = workspace?.files.find((item) => item.id === id);
      if (!workspace || !file || file.backendDocumentId) return false;
      cancelUpload(id);
      setState("workspaces", index(workspace.id), "files", (items) =>
        items.filter((item) => item.id !== id),
      );
      return true;
    },
    async deleteKnowledgeFile(id) {
      const workspace = activeWorkspace();
      const file = workspace?.files.find((item) => item.id === id);
      if (!workspace || !file || file.deleting || !canWrite()) return false;
      if (!file.backendDocumentId) {
        cancelUpload(id);
        setState("workspaces", index(workspace.id), "files", (items) =>
          items.filter((item) => item.id !== id),
        );
        return true;
      }
      patchFile(workspace.id, id, { deleting: true });
      try {
        await client.deleteKnowledgeFile(
          workspace.id,
          file.knowledgeBaseId,
          file.backendDocumentId,
        );
        setState("workspaces", index(workspace.id), "files", (items) =>
          items.filter((item) => item.id !== id),
        );
        persistSelections(workspace.id);
        if (state.previewFileId === id) {
          setState("previewFileId", null);
          setState("activeReference", null);
        }
        void refreshFilesFor(workspace.id, workspaceLoadGeneration);
        return true;
      } catch (error) {
        patchFile(workspace.id, id, { deleting: false });
        setState(
          "workspaces",
          index(workspace.id),
          "fileError",
          error instanceof Error ? error.message : "删除文件失败。",
        );
        return false;
      }
    },
    async createKnowledgeBase(input) {
      const context = beginKnowledgeBaseMutation(null);
      if (!context) return false;
      try {
        const base = await client.createKnowledgeBase(context.workspaceId, input);
        if (
          !isCurrentLoad(context.workspaceId, context.generation) ||
          base.tenant_id !== Number(context.workspaceId) ||
          !base.id
        )
          return false;
        setState("workspaces", context.wi, "knowledgeBases", (items) => [...items, base]);
        return true;
      } catch (error) {
        finishKnowledgeBaseMutation(context.workspaceId, context.generation, error);
        return false;
      } finally {
        finishKnowledgeBaseMutation(context.workspaceId, context.generation);
      }
    },
    async updateKnowledgeBase(id, input) {
      const context = beginKnowledgeBaseMutation(id);
      if (!context) return false;
      try {
        const base = await client.updateKnowledgeBase(context.workspaceId, id, input);
        if (
          !isCurrentLoad(context.workspaceId, context.generation) ||
          base.tenant_id !== Number(context.workspaceId) ||
          base.id !== id
        )
          return false;
        setState("workspaces", context.wi, "knowledgeBases", (items) =>
          items.map((item) => (item.id === id ? base : item)),
        );
        return true;
      } catch (error) {
        finishKnowledgeBaseMutation(context.workspaceId, context.generation, error);
        return false;
      } finally {
        finishKnowledgeBaseMutation(context.workspaceId, context.generation);
      }
    },
    async deleteKnowledgeBase(id) {
      const workspace = activeWorkspace();
      if (!workspace || !controller.canManageWorkspace()) return false;
      const context = beginKnowledgeBaseMutation(id);
      if (!context) return false;
      try {
        await client.deleteKnowledgeBase(context.workspaceId, id);
        if (!isCurrentLoad(context.workspaceId, context.generation)) return false;
        cancelKnowledgeBaseUploads(context.workspaceId, id);
        setState("workspaces", context.wi, "knowledgeBases", (items) =>
          items.filter((item) => item.id !== id),
        );
        setState("workspaces", context.wi, "files", (items) =>
          items.filter((item) => item.knowledgeBaseId !== id),
        );
        if (
          state.previewFileId &&
          !state.workspaces[context.wi]?.files.some((file) => file.id === state.previewFileId)
        ) {
          setState("previewFileId", null);
          setState("activeReference", null);
        }
        return true;
      } catch (error) {
        finishKnowledgeBaseMutation(context.workspaceId, context.generation, error);
        return false;
      } finally {
        finishKnowledgeBaseMutation(context.workspaceId, context.generation);
      }
    },
    async toggleKnowledgeBasePin(id) {
      const context = beginKnowledgeBaseMutation(id);
      if (!context) return false;
      try {
        const base = await client.toggleKnowledgeBasePin(context.workspaceId, id);
        if (
          !isCurrentLoad(context.workspaceId, context.generation) ||
          base.tenant_id !== Number(context.workspaceId) ||
          base.id !== id ||
          base.is_pinned === undefined
        )
          return false;
        setState("workspaces", context.wi, "knowledgeBases", (items) =>
          items.map((item) => (item.id === id ? base : item)),
        );
        return true;
      } catch (error) {
        finishKnowledgeBaseMutation(context.workspaceId, context.generation, error);
        return false;
      } finally {
        finishKnowledgeBaseMutation(context.workspaceId, context.generation);
      }
    },
    canManageWorkspace: () => ["owner", "admin"].includes(activeWorkspace()?.role ?? ""),
    canUseSessions,
    canWriteWorkspace: canWrite,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      workspaceLoadGeneration += 1;
      sessionSelectionGeneration += 1;
      for (const resource of streamResources.values()) resource.controller.abort();
      streamResources.clear();
      for (const sessionId of turnRecoveryResources.keys()) cancelTurnRecovery(sessionId);
      for (const localId of uploadResources.keys()) cancelUpload(localId);
      clearStatusScheduler();
      requests.clear();
      historicalRequests.clear();
      fileRefreshes.clear();
      deletedSessionIds.clear();
    },
  };
  return controller;
}
