export interface ArtifactRevision {
  markdownSha256: string;
  imageManifestSha256: string | null;
  mappingSchemaVersion: number;
}

export interface DocumentSection {
  id: string;
  heading: string;
  level: number;
  markdown: string;
}

export interface TextRange {
  start: number;
  end: number;
  text: string;
}
export type EvidenceSpan = TextRange;

export interface CitationSpan {
  documentId: string;
  sectionId: string;
  chunkId: string;
  /** The artifact attempt from which this span was created. */
  parseAttempt: number;
  chunkContentHash?: string;
  revision: ArtifactRevision;
  source: TextRange;
  rendered: TextRange;
}
export interface DocumentResponse {
  id: string;
  name: string;
  parseAttempt: number;
  revision: ArtifactRevision;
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
export interface CanvasSyncSummary {
  started: number;
  alreadyRunning: number;
  inactive: number;
  triggerFailed: number;
  scanFailed: number;
}
export interface CanvasDataSourceConfig {
  configured: boolean;
  url: string | null;
}

export type CitationUnitKind = "sentence" | "structure";
export interface RetrievalResultMembership {
  resultId: string;
  rank: number;
  score: number;
}
export interface SourceReferenceV2 {
  version: 2;
  id: string;
  fingerprint: string;
  kind: CitationUnitKind | "image";
  snapshot: { text: string; raw: string };
  memberships: RetrievalResultMembership[];
  spans: CitationSpan[];
  locatorFailure?:
    | "artifact_load_failed"
    | "invalid_source_range"
    | "source_text_mismatch"
    | "section_mapping_missing"
    | "rendered_range_mapping_failed"
    | "rendered_text_mismatch";
}
export type SourceReference = SourceReferenceV2;
export type CitationIntegrityStatus = "complete" | "degraded";
export interface CitationDiagnostics {
  malformedTagCount: number;
  unknownIdCount: number;
  duplicateIdCount: number;
  unboundTagCount: number;
  missingCitationCount: number;
  /** True when retrieval returned results but none produced a locatable unit, so
   * the model had nothing to cite. The message stays `complete`: this is a
   * provider-side capability gap, not a citation omission. */
  noLocatableUnits?: boolean;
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
  citation_status: CitationIntegrityStatus;
  citation_diagnostics?: CitationDiagnostics;
}
export interface ChatMessage {
  id: string;
  sequence: number;
  role: "user" | "assistant";
  parts: AnswerPart[];
  references: SourceReference[];
  citation_status?: CitationIntegrityStatus | null;
  citation_diagnostics?: CitationDiagnostics;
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
export type WorkspaceRole = "owner" | "admin" | "contributor" | "viewer";

export interface WorkspaceMember {
  user_id: string;
  email: string;
  username: string;
  avatar?: string;
  role: WorkspaceRole;
  status: "active" | "invited" | "suspended";
  invited_by?: string | null;
  joined_at: string;
}

export interface WorkspaceMemberPage {
  members: WorkspaceMember[];
  total: number;
  page: number;
  page_size: number;
}

export type WorkspaceInvitationStatus = "pending" | "accepted" | "declined" | "revoked" | "expired";

export interface WorkspaceInvitation {
  id: number;
  tenant_id: number;
  tenant_name?: string;
  invitee_user_id: string;
  invitee_email?: string;
  invitee_name?: string;
  invited_by?: string | null;
  inviter_email?: string;
  inviter_name?: string;
  role: WorkspaceRole;
  status: WorkspaceInvitationStatus;
  message?: string;
  expires_at: string;
  responded_at?: string | null;
  created_at: string;
  invite_url?: string;
  is_share_link?: boolean;
  accepted_count?: number;
}

export interface WorkspaceInvitationPage {
  invitations: WorkspaceInvitation[];
  total: number;
  page?: number;
  page_size?: number;
}

export interface WorkspaceMutationResult {
  activeWorkspaceId: string | null;
}

export interface CreatedWorkspaceResult extends WorkspaceMutationResult {
  workspaceId: string;
}

export interface MyWorkspaceInvitations extends WorkspaceInvitationPage {
  pendingCount: number;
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

/** How the application session was established; drives display only. */
export type AuthMethod = "password" | "oauth" | "lti";

/** Workspace directory as resolved from upstream WeKnora data. */
export interface WorkspaceDirectory {
  user: WorkspaceUser;
  activeWorkspaceId: string | null;
  workspaces: WorkspaceRecord[];
  tenantRequired: boolean;
  canCreateWorkspace: boolean;
}
export interface WorkspaceBootstrap extends WorkspaceDirectory {
  authMethod: AuthMethod;
}
export interface WorkspaceCard {
  id: string;
  workspace_id: string;
  content: string;
  position: number;
  created_at: string;
  updated_at: string;
  source_session_id: string | null;
  source_message_id: string | null;
}
export interface WorkspaceCardSource {
  session: SessionDetail;
  target_message_id: string;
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
export interface ChatTagMention {
  id: string;
  type: "tag";
  kb_id: string;
  name?: string;
  kb_name?: string;
}
export interface ChatRequest {
  message: string;
  knowledge_base_id?: string;
  knowledge_base_ids?: string[];
  knowledge_ids?: string[];
  tag_ids?: string[];
  mentioned_items?: ChatTagMention[];
}
export interface StreamHandlers {
  start(data: { turn_id: string; message_id: string }): void;
  title(data: { turn_id: string; title: string }): void;
  delta(data: { turn_id: string; text: string }): void;
  warning?(data: {
    turn_id: string;
    code: "citation_degraded";
    malformed_tag_count: number;
    unknown_id_count: number;
    duplicate_id_count: number;
    unbound_tag_count: number;
    missing_citation_count: number;
  }): void;
  complete(data: ChatResponse & { turn_id: string }): void;
  error(data: { turn_id: string; code: string; message: string; retryable: boolean }): void;
}
