import { api, apiUrl } from "@/lib/http";
import type {
  ChatRequest,
  DocumentResponse,
  SessionDetail,
  SessionSummary,
  StreamHandlers,
  WorkspaceCard,
  WorkspaceSummary,
} from "@/shared/contracts";

export type {
  AnswerPart,
  ChatMessage,
  ChatRequest,
  ChatResponse,
  DocumentResponse,
  DocumentSection,
  EvidenceSpan,
  SessionDetail,
  SessionSummary,
  SourceReference,
  StreamHandlers,
  WorkspaceCard,
  WorkspaceSummary,
} from "@/shared/contracts";

export function fetchDocument(documentId: string): Promise<DocumentResponse> {
  return api.get(`api/documents/${documentId}`).json<DocumentResponse>();
}

export function listWorkspaces(): Promise<WorkspaceSummary[]> {
  return api.get("api/workspaces").json<WorkspaceSummary[]>();
}
export function createWorkspace(name: string): Promise<WorkspaceSummary> {
  return api.post("api/workspaces", { json: { name } }).json<WorkspaceSummary>();
}
export function renameWorkspace(workspaceId: string, name: string): Promise<WorkspaceSummary> {
  return api.patch(`api/workspaces/${workspaceId}`, { json: { name } }).json<WorkspaceSummary>();
}
export function deleteWorkspace(workspaceId: string): Promise<void> {
  return api.delete(`api/workspaces/${workspaceId}`).then(() => undefined);
}
export function listSessions(workspaceId: string): Promise<SessionSummary[]> {
  return api.get(`api/sessions?workspace_id=${workspaceId}`).json<SessionSummary[]>();
}
export function createSession(request: {
  workspace_id: string;
  title?: string;
  workflow_id?: SessionSummary["workflow_id"];
}): Promise<SessionDetail> {
  return api.post("api/sessions", { json: request }).json<SessionDetail>();
}
export function forkSession(sessionId: string): Promise<SessionDetail> {
  return api.post(`api/sessions/${sessionId}/fork`).json<SessionDetail>();
}
export function listCards(workspaceId: string): Promise<WorkspaceCard[]> {
  return api.get(`api/workspaces/${workspaceId}/cards`).json<WorkspaceCard[]>();
}
export function createCard(workspaceId: string, content: string): Promise<WorkspaceCard> {
  return api
    .post(`api/workspaces/${workspaceId}/cards`, { json: { content } })
    .json<WorkspaceCard>();
}
export function reorderCards(workspaceId: string, cardIds: string[]): Promise<WorkspaceCard[]> {
  return api
    .put(`api/workspaces/${workspaceId}/cards/order`, { json: { card_ids: cardIds } })
    .json<WorkspaceCard[]>();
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
    else if (event === "title") handlers.title(payload);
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
