import { vi } from "vitest";
import type { Session, Workspace, WorkspaceState } from "../model";
import type { WorkspaceController } from "../workspaceControllerTypes";

export function session(overrides: Partial<Session> = {}): Session {
  return {
    id: "session-1",
    workspaceId: "workspace-1",
    title: "Planning session",
    workflowId: "blank",
    messageCount: 0,
    messages: [],
    messagesLoaded: true,
    activeTurn: null,
    draft: "",
    responseStatus: "idle",
    responseError: null,
    ...overrides,
  };
}

export function workspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "workspace-1",
    name: "Course workspace",
    description: "Course material",
    status: "active",
    role: "owner",
    business: "teaching",
    storageQuota: 1024,
    storageUsed: 12,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    files: [],
    knowledgeBases: [],
    fileStatus: "idle",
    fileError: null,
    knowledgeBaseMutationStatus: "idle",
    knowledgeBaseMutationId: null,
    knowledgeBaseError: null,
    sessions: [],
    nextSessionCursor: null,
    activeSessionId: null,
    sessionStatus: "idle",
    sessionError: null,
    cards: [],
    cardStatus: "idle",
    cardError: null,
    uploads: [],
    ...overrides,
  };
}

export function controller(
  currentWorkspace: Workspace | undefined = workspace(),
  overrides: Partial<WorkspaceController> = {},
): WorkspaceController {
  const activeSession = () =>
    currentWorkspace?.sessions.find((item) => item.id === currentWorkspace.activeSessionId);
  const state: WorkspaceState = {
    user: null,
    tenantRequired: false,
    canCreateWorkspace: true,
    workspaceStatus: "idle",
    workspaceError: null,
    workspaces: currentWorkspace ? [currentWorkspace] : [],
    activeWorkspaceId: currentWorkspace?.id ?? null,
    sidebarView: "files",
    rightPaneView: "evidence",
    previewFileId: null,
    activeReference: null,
  };
  return {
    state,
    activeWorkspace: () => currentWorkspace,
    activeSession,
    initializeSessions: vi.fn(async () => undefined),
    selectWorkspace: vi.fn(async () => true),
    refreshWorkspaceDirectory: vi.fn(async () => true),
    refreshFiles: vi.fn(async () => true),
    setFileRetrievalSelection: vi.fn(() => true),
    loadCards: vi.fn(async () => true),
    selectSession: vi.fn(async () => true),
    createSession: vi.fn(async () => "session-new"),
    forkSession: vi.fn(async () => ({ status: "success" as const, sessionId: "session-new" })),
    renameSession: vi.fn(async () => "renamed" as const),
    deleteSession: vi.fn(async () => ({ status: "success" as const })),
    createCardFromSelection: vi.fn(async () => "card-new"),
    reorderCards: vi.fn(async () => true),
    updateCard: vi.fn(async () => true),
    deleteCard: vi.fn(async () => true),
    openCardSource: vi.fn(async () => null),
    setSidebarView: vi.fn(),
    setRightPaneView: vi.fn(),
    setDraft: vi.fn(),
    selectFile: vi.fn(async () => true),
    toggleFileRetrieval: vi.fn(() => true),
    loadDocument: vi.fn(async () => true),
    documentStatus: vi.fn(() => "idle" as const),
    sendMessage: vi.fn(async () => true),
    activateReference: vi.fn(() => true),
    selectReferenceSpan: vi.fn(async () => true),
    setReferenceDocumentView: vi.fn(),
    clearActiveReference: vi.fn(),
    uploadFiles: vi.fn(async () => undefined),
    retryFile: vi.fn(async () => true),
    removeUpload: vi.fn(() => true),
    deleteKnowledgeFile: vi.fn(async () => true),
    canManageWorkspace: vi.fn(() => true),
    canUseSessions: vi.fn(() => true),
    canWriteWorkspace: vi.fn(() => true),
    dispose: vi.fn(),
    createKnowledgeBase: vi.fn(async () => true),
    updateKnowledgeBase: vi.fn(async () => true),
    deleteKnowledgeBase: vi.fn(async () => true),
    toggleKnowledgeBasePin: vi.fn(async () => true),
    ...overrides,
  };
}
