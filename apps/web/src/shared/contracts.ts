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
export interface KnowledgeFileSummary {
  id: string;
  name: string;
  fileType: string;
  sizeBytes: number;
  knowledgeBaseId: string;
  parseStatus: "pending" | "processing" | "finalizing" | "completed" | "failed" | "cancelled";
  enableStatus: string;
  filePath: string;
}
export interface KnowledgeBaseSummary {
  id: string;
  name: string;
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
  ordinal: number;
  document_id: string;
  section_id: string;
  evidence: EvidenceSpan;
}
export type AnswerPart =
  | { type: "text"; text: string }
  | { type: "claim"; text: string; reference_ids: string[] };
export interface ChatResponse {
  id: string;
  role: "assistant";
  parts: AnswerPart[];
  references: SourceReference[];
}
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  parts: AnswerPart[];
  references: SourceReference[];
}
export interface ApiEnvelope<T> {
  success: true;
  data: T;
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
// Legacy local-organization contracts remain internal until their server routes are removed.
export interface Tenant {
  id: number;
  name: string;
  description: string;
  status: "active";
  created_at: string;
  updated_at: string;
}
export type OrganizationMemberRole = "owner" | "editor" | "viewer";
export type SharePermission = "viewer" | "editor";
export interface MockUserSummary {
  id: string;
  username: string;
  email: string;
  avatar: string | null;
  tenant_id: number;
}
export interface OrganizationMember extends MockUserSummary {
  organization_id: string;
  user_id: string;
  role: OrganizationMemberRole;
  joined_at: string;
}
export interface KnowledgeBaseShare {
  id: string;
  knowledge_base_id: string;
  organization_id: string;
  permission: SharePermission;
  created_at: string;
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
}
export interface SessionDetail extends SessionSummary {
  messages: ChatMessage[];
}
export interface ChatRequest {
  message: string;
}
export interface StreamHandlers {
  start(data: { message_id: string }): void;
  title(data: { title: string }): void;
  delta(data: { text: string }): void;
  complete(data: ChatResponse): void;
  error(data: {
    code: "configuration_error" | "provider_error" | "no_retrieval_results" | "empty_answer";
    detail: string;
  }): void;
}
