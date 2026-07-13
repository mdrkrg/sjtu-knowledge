import { api } from "@/lib/http";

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

export interface ChatRequest {
  message: string;
  document_ids: string[];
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

export function fetchDocument(documentId: string): Promise<DocumentResponse> {
  return api.get(`api/documents/${documentId}`).json<DocumentResponse>();
}

export function postChat(request: ChatRequest): Promise<ChatResponse> {
  return api.post("api/chat", { json: request }).json<ChatResponse>();
}
