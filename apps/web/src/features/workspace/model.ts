import type {
  ArtifactRevision,
  CitationDiagnostics,
  CitationIntegrityStatus,
  CitationSpan,
  CitationUnitKind,
  KnowledgeBaseSummary,
  KnowledgeProcessingTrace,
  ParseStatus,
  WorkspaceUser,
} from "@/shared/contracts";

export type WorkspaceId = string;
export type SessionId = string;
export type MessageId = string;
export type ReferenceId = string;
export type FileId = string;
export type SidebarView = "files" | "sessions";
export type RightPaneView = "evidence" | "board";
export type WorkflowId = "blank" | "quiz" | "cheatsheet" | "crash-course";
export type FileStatus = "ready" | "processing" | "failed" | "soft-deleted";

export interface EvidenceSpan {
  start: number;
  end: number;
  text: string;
}
export interface ChatReference {
  id: ReferenceId;
  version: 2 | "legacy";
  snapshot: { text: string; raw: string };
  kind: CitationUnitKind | "image" | "legacy";
  spans: CitationSpan[];
  legacyLocation?: { documentId: string; sectionId: string; rendered: EvidenceSpan };
}
export interface CitationPoint {
  key: string;
  ordinal: number;
  referenceIds: ReferenceId[];
  snapshot: { text: string; raw: string };
  spans: CitationSpan[];
  legacyLocation?: ChatReference["legacyLocation"];
  fileId?: FileId;
  sectionId?: string;
  evidence?: EvidenceSpan;
}
export type MessagePart =
  | { type: "text"; text: string }
  | { type: "claim"; text: string; referenceIds: ReferenceId[]; citations: CitationPoint[] };
export interface ChatMessage {
  id: MessageId;
  role: "user" | "assistant";
  deliveryState: "streaming" | "complete";
  content: MessagePart[];
  references?: ChatReference[];
  citationStatus?: CitationIntegrityStatus | "legacy";
  citationDiagnostics?: CitationDiagnostics;
}
export interface Session {
  id: SessionId;
  workspaceId: WorkspaceId;
  title: string;
  workflowId: WorkflowId;
  messageCount: number;
  messages: ChatMessage[];
  messagesLoaded: boolean;
  activeTurn: { id: string; status: "pending" | "streaming" } | null;
  draft: string;
  responseStatus: "idle" | "responding";
  responseError: string | null;
}
export interface FileDocument {
  parseAttempt: number;
  revision: ArtifactRevision;
  sections: { id: string; heading: string; level: number; markdown: string }[];
}

export interface FileAsset {
  id: FileId;
  name: string;
  kind: string;
  sizeBytes: number;
  category: string;
  path: string;
  tags: string[];
  status: FileStatus;
  statusDetail: string;
  parseStatus: ParseStatus;
  enableStatus: string;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
  processedAt: string | null;
  currentStage: string | null;
  currentAttempt: number | null;
  trace?: KnowledgeProcessingTrace;
  knowledgeBaseId: string;
  backendDocumentId?: string;
  retrievalSelected: boolean;
  documentLoadStatus?: "loading" | "loaded" | "failed";
  document?: FileDocument;
  historicalDocuments?: Record<number, FileDocument>;
}
export interface UploadItem {
  localId: string;
  workspaceId: WorkspaceId;
  knowledgeBaseId: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  uploadState: "uploading" | "uploaded" | "failed";
  knowledgeId: string | null;
  parseStatus: ParseStatus | null;
  enableStatus: string | null;
  errorMessage: string;
  statusCheckError: string;
  createdAt: string;
  updatedAt: string;
  processedAt: string | null;
  currentStage: string | null;
  currentAttempt: number | null;
  trace?: KnowledgeProcessingTrace;
  pollStartedAt: number | null;
  pollState: "idle" | "polling" | "paused";
}
export interface WorkspaceCard {
  id: string;
  workspaceId: WorkspaceId;
  content: string;
  position: number;
}
export interface Workspace {
  id: WorkspaceId;
  name: string;
  description: string;
  status: string;
  role: string;
  business: string;
  storageQuota: number;
  storageUsed: number;
  createdAt: string;
  updatedAt: string;
  files: FileAsset[];
  knowledgeBases: KnowledgeBaseSummary[];
  fileStatus: "loading" | "idle" | "error";
  fileError: string | null;
  knowledgeBaseMutationStatus: "idle" | "saving" | "error";
  knowledgeBaseMutationId: string | null;
  knowledgeBaseError: string | null;
  sessions: Session[];
  nextSessionCursor: string | null;
  activeSessionId: SessionId | null;
  sessionStatus: "loading" | "idle" | "error";
  sessionError: string | null;
  cards: WorkspaceCard[];
  cardStatus: "idle" | "loading" | "saving" | "error";
  cardError: string | null;
  uploads: UploadItem[];
}
export interface WorkspaceState {
  user: WorkspaceUser | null;
  tenantRequired: boolean;
  canCreateWorkspace: boolean;
  workspaceStatus: "loading" | "idle" | "switching" | "error";
  workspaceError: string | null;
  workspaces: Workspace[];
  activeWorkspaceId: WorkspaceId | null;
  sidebarView: SidebarView;
  rightPaneView: RightPaneView;
  previewFileId: FileId | null;
  activeReference: {
    workspaceId: WorkspaceId;
    sessionId: SessionId;
    messageId: MessageId;
    citation: CitationPoint;
    spanIndex: number;
    documentView: "auto" | "current" | "historical";
  } | null;
}
