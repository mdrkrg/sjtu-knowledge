import { api, apiUrl } from "@/lib/http";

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

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  parts: AnswerPart[];
  references: SourceReference[];
}

export interface SessionSummary {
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

export interface StreamHandlers {
  start(data: { message_id: string }): void;
  delta(data: { text: string }): void;
  complete(data: ChatResponse): void;
  error(data: { code: string; detail: string }): void;
}

export function fetchDocument(documentId: string): Promise<DocumentResponse> {
  return api.get(`api/documents/${documentId}`).json<DocumentResponse>();
}

export function listSessions(): Promise<SessionSummary[]> {
  return api.get("api/sessions").json<SessionSummary[]>();
}

export function createSession(request: {
  title?: string;
  workflow_id?: SessionSummary["workflow_id"];
}): Promise<SessionDetail> {
  return api.post("api/sessions", { json: request }).json<SessionDetail>();
}

export function fetchSession(sessionId: string): Promise<SessionDetail> {
  return api.get(`api/sessions/${sessionId}`).json<SessionDetail>();
}

export function renameSession(sessionId: string, title: string): Promise<SessionSummary> {
  return api.patch(`api/sessions/${sessionId}`, { json: { title } }).json<SessionSummary>();
}

export function deleteSession(sessionId: string): Promise<void> {
  return api.delete(`api/sessions/${sessionId}`).then(() => undefined);
}

export async function streamChat(
  sessionId: string,
  request: ChatRequest,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(apiUrl(`api/sessions/${sessionId}/messages`), {
    method: "POST",
    signal,
    headers: { Accept: "text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      detail = ((await response.json()) as { detail?: string }).detail ?? detail;
    } catch {
      /* Non-JSON error bodies retain status text. */
    }
    throw new Error(detail);
  }
  if (!response.body) throw new Error("Streaming response has no body");

  const decoder = new TextDecoder();
  let buffer = "";
  const dispatch = (block: string) => {
    const lines = block.split(/\r?\n/);
    let event = "message";
    const data: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (!data.length) return;
    const payload = JSON.parse(data.join("\n"));
    if (event === "start") handlers.start(payload);
    else if (event === "delta") handlers.delta(payload);
    else if (event === "complete") handlers.complete(payload);
    else if (event === "error") handlers.error(payload);
    else throw new Error(`Unknown SSE event: ${event}`);
  };
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    let boundary = buffer.search(/\r?\n\r?\n/);
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary).replace(/^\r?\n\r?\n/, "");
      boundary = buffer.search(/\r?\n\r?\n/);
      dispatch(block);
    }
    if (done) break;
  }
  if (buffer.trim()) dispatch(buffer);
}
