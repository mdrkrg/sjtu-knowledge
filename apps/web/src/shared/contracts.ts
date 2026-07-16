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
export interface WorkspaceSummary {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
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
  document_ids: string[];
}
export interface StreamHandlers {
  start(data: { message_id: string }): void;
  title(data: { title: string }): void;
  delta(data: { text: string }): void;
  complete(data: ChatResponse): void;
  error(data: {
    code: "invalid_citation" | "configuration_error" | "provider_error";
    detail: string;
  }): void;
}
