import type {
  CreateKnowledgeBaseRequest,
  CursorPage,
  KnowledgeBaseDetail,
  KnowledgeCatalog,
  KnowledgeFileStatus,
  UpdateKnowledgeBaseRequest,
  WorkspaceBootstrap,
  WorkspaceRecord,
} from "@/shared/contracts";
import type {
  DocumentResponse,
  SessionDetail,
  SessionSummary,
  StreamHandlers,
  WorkspaceCard as WorkspaceCardContract,
  WorkspaceCardSource,
} from "./api";
import type {
  CitationPoint,
  FileId,
  RightPaneView,
  SessionId,
  SidebarView,
  WorkflowId,
  Workspace,
  WorkspaceId,
  WorkspaceState,
} from "./model";

export interface WorkspaceApiClient {
  fetchWorkspaceBootstrap(): Promise<WorkspaceBootstrap>;
  switchWorkspace(workspaceId: string): Promise<WorkspaceRecord>;
  createWorkspace(input: { name: string; description?: string }): Promise<{ workspaceId: string }>;
  fetchDocument(
    workspaceId: string,
    documentId: string,
    attempt?: number,
  ): Promise<DocumentResponse>;
  listDocuments(workspaceId: string): Promise<KnowledgeCatalog>;
  listSessions(workspaceId: string, cursor?: string): Promise<CursorPage<SessionSummary>>;
  bootstrapSession(workspaceId: string): Promise<SessionDetail>;
  createSession(request: {
    workspace_id: string;
    title?: string;
    workflow_id?: WorkflowId;
  }): Promise<SessionDetail>;
  forkSession(sessionId: string, messageId: string): Promise<SessionDetail>;
  fetchSession(sessionId: string, signal?: AbortSignal): Promise<SessionDetail>;
  renameSession(sessionId: string, title: string): Promise<SessionSummary>;
  deleteSession(sessionId: string): Promise<void>;
  listCards(workspaceId: string): Promise<WorkspaceCardContract[]>;
  createCard(
    workspaceId: string,
    content: string,
    sessionId: string,
    messageId: string,
  ): Promise<WorkspaceCardContract>;
  updateCard(workspaceId: string, cardId: string, content: string): Promise<WorkspaceCardContract>;
  deleteCard(workspaceId: string, cardId: string): Promise<void>;
  getCardSource(workspaceId: string, cardId: string): Promise<WorkspaceCardSource>;
  reorderCards(workspaceId: string, cardIds: string[]): Promise<WorkspaceCardContract[]>;
  streamChat(
    sessionId: string,
    request: { message: string; knowledge_ids: string[] },
    handlers: StreamHandlers,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<void>;
  uploadKnowledgeFile(
    workspaceId: string,
    knowledgeBaseId: string,
    file: File,
    signal?: AbortSignal,
  ): Promise<KnowledgeFileStatus>;
  getKnowledgeFileStatus(
    workspaceId: string,
    knowledgeBaseId: string,
    knowledgeId: string,
    signal?: AbortSignal,
  ): Promise<KnowledgeFileStatus>;
  reparseKnowledgeFile(
    workspaceId: string,
    knowledgeBaseId: string,
    knowledgeId: string,
  ): Promise<KnowledgeFileStatus>;
  createKnowledgeBase(
    workspaceId: string,
    input: CreateKnowledgeBaseRequest,
  ): Promise<KnowledgeBaseDetail>;
  updateKnowledgeBase(
    workspaceId: string,
    id: string,
    input: UpdateKnowledgeBaseRequest,
  ): Promise<KnowledgeBaseDetail>;
  deleteKnowledgeBase(workspaceId: string, id: string): Promise<void>;
  deleteKnowledgeFile(
    workspaceId: string,
    knowledgeBaseId: string,
    knowledgeId: string,
  ): Promise<void>;
  toggleKnowledgeBasePin(workspaceId: string, id: string): Promise<KnowledgeBaseDetail>;
}

export type SessionMutationResult =
  | { status: "success"; sessionId?: SessionId }
  | { status: "busy" | "not-found" | "failure" };

export interface WorkspaceController {
  readonly state: WorkspaceState;
  readonly activeWorkspace: () => Workspace | undefined;
  readonly activeSession: () => Workspace["sessions"][number] | undefined;
  initializeSessions(): Promise<void>;
  selectWorkspace(id: WorkspaceId): Promise<boolean>;
  refreshWorkspaceDirectory(preferredWorkspaceId?: WorkspaceId): Promise<boolean>;
  refreshFiles(): Promise<boolean>;
  setFileRetrievalSelection(fileIds: readonly FileId[], selected: boolean): boolean;
  loadCards(workspaceId?: WorkspaceId): Promise<boolean>;
  selectSession(id: SessionId): Promise<boolean>;
  activateTemporarySession(): boolean;
  isSessionDeleting(id: SessionId): boolean;
  createSession(workflowId: WorkflowId): Promise<SessionId | null>;
  forkSession(id: SessionId, messageId: string): Promise<SessionMutationResult>;
  renameSession(
    id: SessionId,
    title: string,
  ): Promise<"renamed" | "empty-name" | "name-too-long" | "not-found">;
  deleteSession(id: SessionId): Promise<SessionMutationResult>;
  createCardFromSelection(
    content: string,
    sessionId: SessionId,
    messageId: string,
  ): Promise<string | null>;
  updateCard(cardId: string, content: string): Promise<boolean>;
  deleteCard(cardId: string): Promise<boolean>;
  openCardSource(cardId: string): Promise<string | null>;
  reorderCards(cardIds: string[]): Promise<boolean>;
  setSidebarView(view: SidebarView): void;
  setRightPaneView(view: RightPaneView): void;
  setDraft(text: string): void;
  selectFile(fileId: FileId): Promise<boolean>;
  toggleFileRetrieval(fileId: FileId): boolean;
  loadDocument(fileId: FileId): Promise<boolean>;
  documentStatus(fileId: FileId): "idle" | "loading" | "loaded" | "failed";
  sendMessage(): Promise<boolean>;
  activateReference(messageId: string, citation: CitationPoint): boolean;
  selectReferenceSpan(index: number): Promise<boolean>;
  setReferenceDocumentView(view: "current" | "historical"): void;
  clearActiveReference(): void;
  uploadFiles(knowledgeBaseId: string, files: readonly File[]): Promise<void>;
  retryFile(id: FileId): Promise<boolean>;
  removeUpload(id: FileId): boolean;
  deleteKnowledgeFile(id: FileId): Promise<boolean>;
  canManageWorkspace(): boolean;
  canUseSessions(): boolean;
  canWriteWorkspace(): boolean;
  dispose(): void;
  createKnowledgeBase(input: CreateKnowledgeBaseRequest): Promise<boolean>;
  updateKnowledgeBase(id: string, input: UpdateKnowledgeBaseRequest): Promise<boolean>;
  deleteKnowledgeBase(id: string): Promise<boolean>;
  toggleKnowledgeBasePin(id: string): Promise<boolean>;
}
