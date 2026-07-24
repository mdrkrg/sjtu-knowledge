import { isHTTPError } from "ky";
import { api, apiUrl } from "@/lib/http";
import type {
  ChatRequest,
  CreateKnowledgeBaseRequest,
  DocumentResponse,
  KnowledgeBaseDetail,
  KnowledgeCatalog,
  KnowledgeFileStatus,
  SessionDetail,
  SessionSummary,
  StreamHandlers,
  UpdateKnowledgeBaseRequest,
  WorkspaceBootstrap,
  WorkspaceCard,
  WorkspaceRecord,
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
} from "@/shared/contracts";

export function fetchWorkspaceBootstrap(): Promise<WorkspaceBootstrap> {
  return api.get("api/workspaces").json<WorkspaceBootstrap>();
}

export function switchWorkspace(workspaceId: string): Promise<WorkspaceRecord> {
  return api
    .post("api/workspaces/switch", { json: { workspace_id: Number(workspaceId) } })
    .json<WorkspaceRecord>();
}

const workspaceQuery = (workspaceId: string): string =>
  new URLSearchParams({ workspace_id: workspaceId }).toString();

export class WorkspaceRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "WorkspaceRequestError";
  }
}

async function workspaceRequest<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (!isHTTPError(error)) throw error;
    const body = (await error.response
      .clone()
      .json()
      .catch(() => undefined)) as { error?: string } | undefined;
    throw new WorkspaceRequestError(error.response.status, body?.error || error.message);
  }
}

export function uploadKnowledgeFile(
  workspaceId: string,
  knowledgeBaseId: string,
  file: File,
  signal?: AbortSignal,
): Promise<KnowledgeFileStatus> {
  const body = new FormData();
  body.append("file", file);
  return workspaceRequest(
    api
      .post(
        `api/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/documents?${workspaceQuery(workspaceId)}`,
        { body, signal, timeout: false },
      )
      .json<KnowledgeFileStatus>(),
  );
}

export function getKnowledgeFileStatus(
  workspaceId: string,
  knowledgeBaseId: string,
  knowledgeId: string,
  signal?: AbortSignal,
): Promise<KnowledgeFileStatus> {
  return workspaceRequest(
    api
      .get(
        `api/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/documents/${encodeURIComponent(knowledgeId)}/status?${workspaceQuery(workspaceId)}`,
        { signal },
      )
      .json<KnowledgeFileStatus>(),
  );
}

export function deleteKnowledgeFile(
  workspaceId: string,
  knowledgeBaseId: string,
  knowledgeId: string,
): Promise<void> {
  return workspaceRequest(
    api.delete(
      `api/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/documents/${encodeURIComponent(knowledgeId)}?${workspaceQuery(workspaceId)}`,
    ),
  ).then(() => undefined);
}

export function listDocuments(workspaceId: string): Promise<KnowledgeCatalog> {
  return api.get(`api/documents?${workspaceQuery(workspaceId)}`).json<KnowledgeCatalog>();
}

export function listKnowledgeBases(workspaceId: string): Promise<KnowledgeBaseDetail[]> {
  return workspaceRequest(
    api.get(`api/knowledge-bases?${workspaceQuery(workspaceId)}`).json<KnowledgeBaseDetail[]>(),
  );
}
export function getKnowledgeBase(workspaceId: string, id: string): Promise<KnowledgeBaseDetail> {
  return workspaceRequest(
    api
      .get(`api/knowledge-bases/${encodeURIComponent(id)}?${workspaceQuery(workspaceId)}`)
      .json<KnowledgeBaseDetail>(),
  );
}
export function createKnowledgeBase(
  workspaceId: string,
  input: CreateKnowledgeBaseRequest,
): Promise<KnowledgeBaseDetail> {
  return workspaceRequest(
    api
      .post(`api/knowledge-bases?${workspaceQuery(workspaceId)}`, { json: input })
      .json<KnowledgeBaseDetail>(),
  );
}
export function updateKnowledgeBase(
  workspaceId: string,
  id: string,
  input: UpdateKnowledgeBaseRequest,
): Promise<KnowledgeBaseDetail> {
  return workspaceRequest(
    api
      .put(`api/knowledge-bases/${encodeURIComponent(id)}?${workspaceQuery(workspaceId)}`, {
        json: input,
      })
      .json<KnowledgeBaseDetail>(),
  );
}
export function deleteKnowledgeBase(workspaceId: string, id: string): Promise<void> {
  return workspaceRequest(
    api.delete(`api/knowledge-bases/${encodeURIComponent(id)}?${workspaceQuery(workspaceId)}`),
  ).then(() => undefined);
}
export function toggleKnowledgeBasePin(
  workspaceId: string,
  id: string,
): Promise<KnowledgeBaseDetail> {
  return workspaceRequest(
    api
      .put(`api/knowledge-bases/${encodeURIComponent(id)}/pin?${workspaceQuery(workspaceId)}`)
      .json<KnowledgeBaseDetail>(),
  );
}

export function fetchDocument(workspaceId: string, documentId: string): Promise<DocumentResponse> {
  return api
    .get(`api/documents/${encodeURIComponent(documentId)}?${workspaceQuery(workspaceId)}`)
    .json<DocumentResponse>();
}

export function listSessions(workspaceId: string): Promise<SessionSummary[]> {
  return api.get(`api/sessions?${workspaceQuery(workspaceId)}`).json<SessionSummary[]>();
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
    headers: {
      Accept: "text/event-stream",
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    let message = response.statusText;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      message = body.error?.message ?? message;
    } catch {
      /* Non-JSON error bodies retain status text. */
    }
    throw new Error(message);
  }
  if (!response.body) throw new Error("Streaming response has no body");

  const decoder = new TextDecoder();
  let buffer = "";
  let terminal = false;
  const dispatch = (block: string) => {
    if (terminal) return;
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
    else if (event === "complete") {
      terminal = true;
      handlers.complete(payload);
    } else if (event === "error") {
      terminal = true;
      handlers.error(payload);
    } else throw new Error(`Unknown SSE event: ${event}`);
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
  if (!terminal) throw new Error("聊天流在完成前中断。");
}
