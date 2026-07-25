export interface DocumentSection {
  id: string;
  heading: string;
  level: number;
  markdown: string;
}
export interface DocumentResponse {
  id: string;
  name: string;
  sections: DocumentSection[];
}
export type ParseStatus =
  | "pending"
  | "processing"
  | "finalizing"
  | "completed"
  | "failed"
  | "cancelled";
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export interface JsonObject {
  [key: string]: JsonValue;
}
export interface KnowledgeProcessingSpan {
  knowledgeId: string;
  attempt: number;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: string;
  status: string;
  input?: JsonObject;
  output?: JsonObject;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  createdAt: string;
  updatedAt: string;
  children: KnowledgeProcessingSpan[];
}
export interface KnowledgeProcessingTrace extends KnowledgeProcessingSpan {}
export interface KnowledgeFileStatus {
  id: string;
  knowledgeBaseId: string;
  name: string;
  fileType: string;
  sizeBytes: number;
  parseStatus: ParseStatus;
  enableStatus: string;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
  processedAt: string | null;
  currentAttempt?: number;
  currentStage?: string;
  trace?: KnowledgeProcessingTrace;
}
export interface KnowledgeFileSummary extends KnowledgeFileStatus {
  filePath: string;
}
export type KnowledgeBaseType = "document" | "faq";
export interface KnowledgeBaseSummary {
  id: string;
  name: string;
  type?: KnowledgeBaseType;
  description?: string;
  tenant_id?: number;
  summary_model_id?: string;
  is_pinned?: boolean;
  pinned_at?: string | null;
  knowledge_count?: number;
  chunk_count?: number;
  processing_count?: number;
  my_permission?: "viewer" | "editor";
  created_at?: string;
  updated_at?: string;
}
export interface KnowledgeBaseDetail extends KnowledgeBaseSummary {
  type: KnowledgeBaseType;
  description: string;
  tenant_id: number;
  created_at: string;
  updated_at: string;
}
export interface CreateKnowledgeBaseRequest {
  name: string;
  description?: string;
  type?: KnowledgeBaseType;
}
export interface UpdateKnowledgeBaseRequest {
  name?: string;
  description?: string;
}
export interface KnowledgeCatalog {
  knowledgeBases: KnowledgeBaseSummary[];
  files: KnowledgeFileSummary[];
}
export interface EvidenceSpan {
  start: number;
  end: number;
  text: string;
}
export interface SourceReference {
  id: string;
  ordinal?: number;
  document_id: string;
  section_id: string;
  evidence: EvidenceSpan;
}
export type AnswerPart =
  | { type: "text"; text: string }
  | { type: "claim"; text: string; reference_ids: string[] };
export type TurnStatus = "pending" | "streaming" | "completed" | "failed" | "cancelled";

export interface ChatResponse {
  id: string;
  role: "assistant";
  parts: AnswerPart[];
  references: SourceReference[];
}
export interface ChatMessage {
  id: string;
  sequence: number;
  role: "user" | "assistant";
  parts: AnswerPart[];
  references: SourceReference[];
  created_at: string;
  turn_id: string | null;
  turn_status: TurnStatus | null;
}
export interface ApiEnvelope<T> {
  success: true;
  data: T;
}

export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}

export interface CursorPage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface WorkspaceUser {
  id: string;
  username: string;
  email: string;
  avatar: string;
  canAccessAllWorkspaces: boolean;
  isSystemAdmin: boolean;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  description: string;
  status: string;
  role: string;
  business: string;
  storageQuota: number;
  storageUsed: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceBootstrap {
  user: WorkspaceUser;
  activeWorkspaceId: string | null;
  workspaces: WorkspaceRecord[];
  tenantRequired: boolean;
  canCreateWorkspace: boolean;
}
export interface WorkspaceCard {
  id: string;
  workspace_id: string;
  content: string;
  position: number;
  created_at: string;
  updated_at: string;
}
export interface SessionSummary {
  workspace_id: string;
  id: string;
  title: string;
  workflow_id: "blank" | "quiz" | "cheatsheet" | "crash-course";
  created_at: string;
  updated_at: string;
  message_count: number;
  active_turn: { id: string; status: "pending" | "streaming" } | null;
}
export interface SessionDetail extends SessionSummary {
  messages: CursorPage<ChatMessage>;
}
export interface ChatRequest {
  message: string;
  knowledge_ids?: string[];
}
export interface StreamHandlers {
  start(data: { turn_id: string; message_id: string }): void;
  title(data: { turn_id: string; title: string }): void;
  delta(data: { turn_id: string; text: string }): void;
  complete(data: ChatResponse & { turn_id: string }): void;
  error(data: { turn_id: string; code: string; message: string; retryable: boolean }): void;
}
