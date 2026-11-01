import { isHTTPError } from "ky";
import { api, apiUrl } from "@/lib/http";
import { notePageSessionEnded, pageSessionHeaders } from "@/lib/session-context";
import type {
  ApiEnvelope,
  ApiError,
  CanvasDataSourceConfig,
  CanvasSyncSummary,
  ChatRequest,
  CreatedWorkspaceResult,
  CreateKnowledgeBaseRequest,
  CursorPage,
  DocumentResponse,
  KnowledgeBaseDetail,
  KnowledgeCatalog,
  KnowledgeFileStatus,
  MyWorkspaceInvitations,
  SessionDetail,
  SessionSummary,
  StreamHandlers,
  UpdateKnowledgeBaseRequest,
  WorkspaceBootstrap,
  WorkspaceCard,
  WorkspaceCardSource,
  WorkspaceInvitation,
  WorkspaceInvitationPage,
  WorkspaceMemberPage,
  WorkspaceRecord,
  WorkspaceRole,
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
  WorkspaceCardSource,
} from "@/shared/contracts";

export function fetchWorkspaceBootstrap(): Promise<WorkspaceBootstrap> {
  return apiData(api.get("workspaces").json<ApiEnvelope<WorkspaceBootstrap>>());
}

export function switchWorkspace(workspaceId: string): Promise<WorkspaceRecord> {
  return apiData(
    api
      .post("workspaces/switch", { json: { workspace_id: Number(workspaceId) } })
      .json<ApiEnvelope<WorkspaceRecord>>(),
  );
}
export function fetchCanvasDataSourceConfig(): Promise<CanvasDataSourceConfig> {
  return apiData(api.get("config/datasource").json<ApiEnvelope<CanvasDataSourceConfig>>());
}

export function syncCanvas(workspaceId: string): Promise<CanvasSyncSummary> {
  return apiData(
    api
      .post(`workspaces/${encodeURIComponent(workspaceId)}/canvas-sync`, { timeout: false })
      .json<ApiEnvelope<CanvasSyncSummary>>(),
  );
}

export function createWorkspace(input: {
  name: string;
  description?: string;
}): Promise<CreatedWorkspaceResult> {
  return apiData(
    api.post("workspaces", { json: input }).json<ApiEnvelope<CreatedWorkspaceResult>>(),
  );
}

export function updateWorkspace(
  workspaceId: string,
  input: { name?: string; description?: string },
): Promise<void> {
  return apiData(
    api.put(`workspaces/${workspaceId}`, { json: input }).json<ApiEnvelope<null>>(),
  ).then(() => undefined);
}

export function deleteWorkspace(workspaceId: string): Promise<void> {
  return apiData(api.delete(`workspaces/${workspaceId}`).json<ApiEnvelope<null>>()).then(
    () => undefined,
  );
}

export function leaveWorkspace(workspaceId: string): Promise<void> {
  return apiData(api.post(`workspaces/${workspaceId}/leave`).json<ApiEnvelope<null>>()).then(
    () => undefined,
  );
}

export function listWorkspaceMembers(
  workspaceId: string,
  params: { page: number; pageSize: number; q?: string },
): Promise<WorkspaceMemberPage> {
  const searchParams = new URLSearchParams({
    page: String(params.page),
    page_size: String(params.pageSize),
  });
  if (params.q) searchParams.set("q", params.q);
  return apiData(
    api
      .get(`workspaces/${workspaceId}/members?${searchParams}`)
      .json<ApiEnvelope<WorkspaceMemberPage>>(),
  );
}

export function updateWorkspaceMemberRole(
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<void> {
  return apiData(
    api
      .put(`workspaces/${workspaceId}/members/${encodeURIComponent(userId)}`, {
        json: { role },
      })
      .json<ApiEnvelope<null>>(),
  ).then(() => undefined);
}

export function removeWorkspaceMember(workspaceId: string, userId: string): Promise<void> {
  return workspaceRequest(
    api.delete(`workspaces/${workspaceId}/members/${encodeURIComponent(userId)}`),
  ).then(() => undefined);
}

export function listWorkspaceInvitations(
  workspaceId: string,
  page: number,
  pageSize: number,
): Promise<WorkspaceInvitationPage> {
  const search = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  return apiData(
    api
      .get(`workspaces/${workspaceId}/invitations?${search}`)
      .json<ApiEnvelope<WorkspaceInvitationPage>>(),
  );
}

export function inviteWorkspaceMember(
  workspaceId: string,
  input: { email: string; role: WorkspaceRole; message?: string },
): Promise<WorkspaceInvitation> {
  return apiData(
    api
      .post(`workspaces/${workspaceId}/invitations`, { json: input })
      .json<ApiEnvelope<WorkspaceInvitation>>(),
  );
}

export function revokeWorkspaceInvitation(
  workspaceId: string,
  invitationId: number,
): Promise<void> {
  return workspaceRequest(api.delete(`workspaces/${workspaceId}/invitations/${invitationId}`)).then(
    () => undefined,
  );
}

export function createWorkspaceInviteLink(
  workspaceId: string,
  input: { role: WorkspaceRole; message?: string },
): Promise<WorkspaceInvitation> {
  return apiData(
    api
      .post(`workspaces/${workspaceId}/invite-links`, { json: input })
      .json<ApiEnvelope<WorkspaceInvitation>>(),
  );
}

export function listMyWorkspaceInvitations(): Promise<MyWorkspaceInvitations> {
  return apiData(api.get("workspaces/invitations").json<ApiEnvelope<MyWorkspaceInvitations>>());
}

export function acceptWorkspaceInvitation(invitationId: number): Promise<CreatedWorkspaceResult> {
  return apiData(
    api
      .post(`workspaces/invitations/${invitationId}/accept`)
      .json<ApiEnvelope<CreatedWorkspaceResult>>(),
  );
}

export function declineWorkspaceInvitation(invitationId: number): Promise<void> {
  return workspaceRequest(api.post(`workspaces/invitations/${invitationId}/decline`)).then(
    () => undefined,
  );
}

const workspaceQuery = (workspaceId: string): string =>
  new URLSearchParams({ workspace_id: workspaceId }).toString();

/**
 * Interface copy for the API failure codes this client can receive. Server
 * messages are diagnostic (English or upstream text), so they stay out of the
 * Chinese interface; unknown codes fall back to the HTTP status.
 */
const REQUEST_ERROR_MESSAGES: Record<string, string> = {
  ACTIVE_WORKSPACE_DELETE_FORBIDDEN: "请先切换到其他知识空间，再删除当前知识空间。",
  CARD_SOURCE_UNAVAILABLE: "卡片来源已不可用，请刷新后重试。",
  INVALID_CURSOR: "列表已更新，请重新加载。",
  INVALID_MESSAGE: "消息内容无效，请修改后重试。",
  INVALID_REQUEST: "请求参数无效，请刷新后重试。",
  INTERNAL_ERROR: "服务暂时不可用，请刷新后重试。",
  PROVIDER_CONFLICT: "操作与当前状态冲突，请刷新后重试。",
  PROVIDER_ERROR: "知识空间服务暂时不可用，请稍后重试。",
  SESSION_BUSY: "会话正在生成回答，请先停止后再试。",
  SESSION_NOT_FOUND: "会话不存在或已被删除。",
  WORKSPACE_FORBIDDEN: "没有该知识空间的操作权限。",
  WORKSPACE_NOT_FOUND: "知识空间不存在或已被删除。",
};

function requestErrorMessage(status: number, code?: string): string {
  if (code && REQUEST_ERROR_MESSAGES[code]) return REQUEST_ERROR_MESSAGES[code];
  if (status === 401) return "登录已失效，请重新登录。";
  if (status === 403) return "当前账号没有执行这项操作的权限。";
  if (status === 404) return "内容不存在或已被删除。";
  if (status === 409) return "操作与当前状态冲突，请刷新后重试。";
  if (status === 413) return "内容超出大小限制。";
  if (status === 422) return "提交的内容无效，请检查后重试。";
  if (status >= 500) return "服务暂时不可用，请稍后重试。";
  return "操作失败，请稍后重试。";
}

export class WorkspaceRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "WorkspaceRequestError";
  }
}

function throwTransportError(error: unknown): never {
  // A transport failure has no server copy, so the browser's English message
  // must not reach this Chinese interface.
  if (error instanceof TypeError)
    throw new WorkspaceRequestError(0, "网络异常，请稍后重试。", "NETWORK_ERROR");
  throw error;
}

async function workspaceRequest<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (!isHTTPError(error)) throwTransportError(error);
    const body = error.data as ApiError | undefined;
    const code = body?.error?.code;
    notePageSessionEnded(code);
    throw new WorkspaceRequestError(
      error.response.status,
      requestErrorMessage(error.response.status, code),
      code,
    );
  }
}

const apiData = async <T>(request: Promise<ApiEnvelope<T>>): Promise<T> =>
  (await workspaceRequest(request)).data;

export function uploadKnowledgeFile(
  workspaceId: string,
  knowledgeBaseId: string,
  file: File,
  signal?: AbortSignal,
): Promise<KnowledgeFileStatus> {
  const body = new FormData();
  body.append("file", file);
  return apiData(
    api
      .post(
        `knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/documents?${workspaceQuery(workspaceId)}`,
        { body, signal, timeout: false },
      )
      .json<ApiEnvelope<KnowledgeFileStatus>>(),
  );
}

export function getKnowledgeFileStatus(
  workspaceId: string,
  knowledgeBaseId: string,
  knowledgeId: string,
  signal?: AbortSignal,
): Promise<KnowledgeFileStatus> {
  return apiData(
    api
      .get(
        `knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/documents/${encodeURIComponent(knowledgeId)}/status?${workspaceQuery(workspaceId)}`,
        { signal },
      )
      .json<ApiEnvelope<KnowledgeFileStatus>>(),
  );
}
export function reparseKnowledgeFile(
  workspaceId: string,
  knowledgeBaseId: string,
  knowledgeId: string,
): Promise<KnowledgeFileStatus> {
  return apiData(
    api
      .post(
        `knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/documents/${encodeURIComponent(knowledgeId)}/reparse?${workspaceQuery(workspaceId)}`,
      )
      .json<ApiEnvelope<KnowledgeFileStatus>>(),
  );
}

export function deleteKnowledgeFile(
  workspaceId: string,
  knowledgeBaseId: string,
  knowledgeId: string,
): Promise<void> {
  return workspaceRequest(
    api.delete(
      `knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/documents/${encodeURIComponent(knowledgeId)}?${workspaceQuery(workspaceId)}`,
    ),
  ).then(() => undefined);
}

export function listDocuments(workspaceId: string): Promise<KnowledgeCatalog> {
  return apiData(
    api.get(`documents?${workspaceQuery(workspaceId)}`).json<ApiEnvelope<KnowledgeCatalog>>(),
  );
}

export function listKnowledgeBases(workspaceId: string): Promise<KnowledgeBaseDetail[]> {
  return workspaceRequest(
    api.get(`knowledge-bases?${workspaceQuery(workspaceId)}`).json<KnowledgeBaseDetail[]>(),
  );
}
export function getKnowledgeBase(workspaceId: string, id: string): Promise<KnowledgeBaseDetail> {
  return workspaceRequest(
    api
      .get(`knowledge-bases/${encodeURIComponent(id)}?${workspaceQuery(workspaceId)}`)
      .json<KnowledgeBaseDetail>(),
  );
}
export function createKnowledgeBase(
  workspaceId: string,
  input: CreateKnowledgeBaseRequest,
): Promise<KnowledgeBaseDetail> {
  return workspaceRequest(
    api
      .post(`knowledge-bases?${workspaceQuery(workspaceId)}`, { json: input })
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
      .put(`knowledge-bases/${encodeURIComponent(id)}?${workspaceQuery(workspaceId)}`, {
        json: input,
      })
      .json<KnowledgeBaseDetail>(),
  );
}
export function deleteKnowledgeBase(workspaceId: string, id: string): Promise<void> {
  return workspaceRequest(
    api.delete(`knowledge-bases/${encodeURIComponent(id)}?${workspaceQuery(workspaceId)}`),
  ).then(() => undefined);
}
export function toggleKnowledgeBasePin(
  workspaceId: string,
  id: string,
): Promise<KnowledgeBaseDetail> {
  return workspaceRequest(
    api
      .put(`knowledge-bases/${encodeURIComponent(id)}/pin?${workspaceQuery(workspaceId)}`)
      .json<KnowledgeBaseDetail>(),
  );
}

export function fetchDocument(
  workspaceId: string,
  documentId: string,
  attempt?: number,
): Promise<DocumentResponse> {
  const query = new URLSearchParams({ workspace_id: workspaceId });
  if (attempt !== undefined) query.set("attempt", String(attempt));
  return apiData(
    api
      .get(`documents/${encodeURIComponent(documentId)}?${query}`)
      .json<ApiEnvelope<DocumentResponse>>(),
  );
}

export function listSessions(
  workspaceId: string,
  cursor?: string,
): Promise<CursorPage<SessionSummary>> {
  const search = new URLSearchParams({ workspace_id: workspaceId, limit: "30" });
  if (cursor) search.set("cursor", cursor);
  return apiData(api.get(`sessions?${search}`).json<ApiEnvelope<CursorPage<SessionSummary>>>());
}
export function bootstrapSession(workspaceId: string): Promise<SessionDetail> {
  return apiData(
    api
      .put("sessions/bootstrap", { json: { workspace_id: workspaceId } })
      .json<ApiEnvelope<{ session: SessionDetail; created: boolean }>>(),
  ).then(({ session }) => session);
}
export function createSession(request: {
  workspace_id: string;
  title?: string;
  workflow_id?: SessionSummary["workflow_id"];
}): Promise<SessionDetail> {
  return apiData(api.post("sessions", { json: request }).json<ApiEnvelope<SessionDetail>>());
}
export function forkSession(sessionId: string, messageId: string): Promise<SessionDetail> {
  return apiData(
    api
      .post(`sessions/${sessionId}/fork`, { json: { message_id: messageId } })
      .json<ApiEnvelope<SessionDetail>>(),
  );
}
export function listCards(workspaceId: string): Promise<WorkspaceCard[]> {
  return apiData(api.get(`workspaces/${workspaceId}/cards`).json<ApiEnvelope<WorkspaceCard[]>>());
}
export function createCard(
  workspaceId: string,
  content: string,
  sessionId: string,
  messageId: string,
): Promise<WorkspaceCard> {
  return apiData(
    api
      .post(`workspaces/${workspaceId}/cards`, {
        json: {
          content,
          source_session_id: sessionId,
          source_message_id: messageId,
        },
      })
      .json<ApiEnvelope<WorkspaceCard>>(),
  );
}
export function updateCard(
  workspaceId: string,
  cardId: string,
  content: string,
): Promise<WorkspaceCard> {
  return apiData(
    api
      .patch(`workspaces/${workspaceId}/cards/${cardId}`, { json: { content } })
      .json<ApiEnvelope<WorkspaceCard>>(),
  );
}
export function deleteCard(workspaceId: string, cardId: string): Promise<void> {
  return workspaceRequest(api.delete(`workspaces/${workspaceId}/cards/${cardId}`)).then(
    () => undefined,
  );
}
export function getCardSource(workspaceId: string, cardId: string): Promise<WorkspaceCardSource> {
  return apiData(
    api
      .get(`workspaces/${workspaceId}/cards/${cardId}/source`)
      .json<ApiEnvelope<WorkspaceCardSource>>(),
  );
}
export function reorderCards(workspaceId: string, cardIds: string[]): Promise<WorkspaceCard[]> {
  return apiData(
    api
      .put(`workspaces/${workspaceId}/cards/order`, { json: { card_ids: cardIds } })
      .json<ApiEnvelope<WorkspaceCard[]>>(),
  );
}

export function fetchSession(sessionId: string, signal?: AbortSignal): Promise<SessionDetail> {
  const search = new URLSearchParams({ message_limit: "50" });
  return apiData(
    api.get(`sessions/${sessionId}?${search}`, { signal }).json<ApiEnvelope<SessionDetail>>(),
  );
}

export function renameSession(sessionId: string, title: string): Promise<SessionSummary> {
  return apiData(
    api.patch(`sessions/${sessionId}`, { json: { title } }).json<ApiEnvelope<SessionSummary>>(),
  );
}

export function deleteSession(sessionId: string): Promise<void> {
  return workspaceRequest(api.delete(`sessions/${sessionId}`)).then(() => undefined);
}

export async function streamChat(
  sessionId: string,
  request: ChatRequest,
  handlers: StreamHandlers,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(apiUrl(`sessions/${sessionId}/messages`), {
      method: "POST",
      signal,
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        ...pageSessionHeaders(),
      },
      body: JSON.stringify(request),
    });
  } catch (error) {
    throwTransportError(error);
  }
  if (!response.ok) {
    let code: string | undefined;
    try {
      code = ((await response.json()) as ApiError).error.code;
    } catch {
      /* A non-JSON error body still maps through the HTTP status. */
    }
    notePageSessionEnded(code);
    throw new WorkspaceRequestError(
      response.status,
      requestErrorMessage(response.status, code),
      code,
    );
  }
  if (!response.body) throw new Error("连接中断，请重试。");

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
    else if (event === "warning") handlers.warning?.(payload);
    else if (event === "complete") {
      terminal = true;
      handlers.complete(payload);
    } else if (event === "error") {
      terminal = true;
      handlers.error(payload);
    } else throw new Error("回答服务响应异常，请重试。");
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
