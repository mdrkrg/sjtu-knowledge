import {
  type CurrentUserData,
  type Knowledge,
  type KnowledgeBase,
  type TokenProvider,
  type KnowledgeProcessingSpan as UpstreamKnowledgeProcessingSpan,
  type WeKnoraApiError,
  type WeKnoraClient,
  WeKnoraSession,
} from "@sjtu-knowledge/weknora-sdk";
import type {
  CreateKnowledgeBaseRequest,
  KnowledgeBaseDetail,
  KnowledgeCatalog,
  KnowledgeFileStatus,
  KnowledgeFileSummary,
  KnowledgeProcessingSpan,
  UpdateKnowledgeBaseRequest,
  WorkspaceBootstrap,
  WorkspaceRecord,
} from "@/shared/contracts";
import { WorkspaceAuthorizationError } from "./errors";

export type { WeKnoraApiError };

export interface WeKnoraService {
  client: Pick<WeKnoraClient, "knowledgeBases" | "knowledge" | "search">;
  workspaceId: number;
  authMe(): Promise<CurrentUserData>;
  listKnowledgeBases(): Promise<KnowledgeBaseDetail[]>;
  getKnowledgeBase(id: string): Promise<KnowledgeBaseDetail>;
  createKnowledgeBase(input: CreateKnowledgeBaseRequest): Promise<KnowledgeBaseDetail>;
  updateKnowledgeBase(id: string, input: UpdateKnowledgeBaseRequest): Promise<KnowledgeBaseDetail>;
  deleteKnowledgeBase(id: string): Promise<void>;
  toggleKnowledgeBasePin(id: string): Promise<KnowledgeBaseDetail>;
  listKnowledgeCatalog(): Promise<KnowledgeCatalog>;
  listKnowledgeFiles(): Promise<KnowledgeFileSummary[]>;
  uploadKnowledgeFile(knowledgeBaseId: string, file: File): Promise<KnowledgeFileStatus>;
  deleteKnowledgeFile(knowledgeBaseId: string, knowledgeId: string): Promise<void>;
  getKnowledgeFileStatus(
    knowledgeBaseId: string,
    knowledgeId: string,
  ): Promise<KnowledgeFileStatus>;
}

export type { WorkspaceBootstrap, WorkspaceRecord } from "@/shared/contracts";

const configurationError = "WEKNORA_BASE_URL must be configured";

class MemoryTokenStore implements TokenProvider {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;

  async getAccessToken(): Promise<string | null> {
    return this.accessToken;
  }

  async getRefreshToken(): Promise<string | null> {
    return this.refreshToken;
  }

  async setTokens(accessToken: string, refreshToken: string): Promise<void> {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
  }

  async clear(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
  }
}

export interface WeKnoraPrincipal {
  userId: string;
  sessionId: string;
  tokenProvider: TokenProvider;
}

export interface WeKnoraLoginResult {
  currentUser: CurrentUserData;
  accessToken: string;
  tokenProvider: TokenProvider;
  refreshToken: string;
}

const baseUrl = (): string => {
  const value = process.env.WEKNORA_BASE_URL;
  if (!value) throw new Error(configurationError);
  return value;
};
export function toKnowledgeFileStatus(knowledge: Knowledge): KnowledgeFileStatus {
  return {
    id: knowledge.id,
    name: knowledge.title || knowledge.file_name || knowledge.id,
    fileType: knowledge.file_type,
    sizeBytes: knowledge.file_size,
    knowledgeBaseId: knowledge.knowledge_base_id,
    parseStatus: knowledge.parse_status,
    enableStatus: knowledge.enable_status,
    ...(knowledge.error_message === undefined ? {} : { errorMessage: knowledge.error_message }),
    ...(knowledge.created_at === undefined ? {} : { createdAt: knowledge.created_at }),
    ...(knowledge.updated_at === undefined ? {} : { updatedAt: knowledge.updated_at }),
    ...(knowledge.processed_at === undefined ? {} : { processedAt: knowledge.processed_at }),
  } as KnowledgeFileStatus;
}
function toSummary(knowledge: Knowledge): KnowledgeFileSummary {
  return { ...toKnowledgeFileStatus(knowledge), filePath: knowledge.file_path };
}

export function toKnowledgeBaseDetail(base: KnowledgeBase): KnowledgeBaseDetail {
  return {
    id: base.id,
    name: base.name,
    ...(base.type === undefined ? {} : { type: base.type }),
    ...(base.description === undefined ? {} : { description: base.description }),
    ...(base.tenant_id === undefined ? {} : { tenant_id: base.tenant_id }),
    ...(base.summary_model_id === undefined ? {} : { summary_model_id: base.summary_model_id }),
    ...(base.is_pinned === undefined ? {} : { is_pinned: base.is_pinned }),
    ...(base.pinned_at === undefined ? {} : { pinned_at: base.pinned_at }),
    ...(base.knowledge_count === undefined ? {} : { knowledge_count: base.knowledge_count }),
    ...(base.chunk_count === undefined ? {} : { chunk_count: base.chunk_count }),
    ...(base.processing_count === undefined ? {} : { processing_count: base.processing_count }),
    ...(base.my_permission === undefined ? {} : { my_permission: base.my_permission }),
    ...(base.created_at === undefined ? {} : { created_at: base.created_at }),
    ...(base.updated_at === undefined ? {} : { updated_at: base.updated_at }),
  } as KnowledgeBaseDetail;
}

function toKnowledgeProcessingSpan(span: UpstreamKnowledgeProcessingSpan): KnowledgeProcessingSpan {
  return {
    knowledgeId: span.knowledge_id,
    attempt: span.attempt,
    spanId: span.span_id,
    ...(span.parent_span_id === undefined ? {} : { parentSpanId: span.parent_span_id }),
    name: span.name,
    kind: span.kind,
    status: span.status,
    ...(span.input === undefined ? {} : { input: span.input }),
    ...(span.output === undefined ? {} : { output: span.output }),
    ...(span.started_at === undefined ? {} : { startedAt: span.started_at }),
    ...(span.finished_at === undefined ? {} : { finishedAt: span.finished_at }),
    ...(span.duration_ms === undefined ? {} : { durationMs: span.duration_ms }),
    createdAt: span.created_at,
    updatedAt: span.updated_at,
    children: (span.children ?? []).map(toKnowledgeProcessingSpan),
  };
}

async function requireWorkspaceKnowledgeBase(
  knowledgeBaseId: string,
  service: Pick<WeKnoraService, "client" | "workspaceId">,
): Promise<KnowledgeBase> {
  const base = await service.client.knowledgeBases.get(knowledgeBaseId);
  if (base.id !== knowledgeBaseId || base.tenant_id !== service.workspaceId)
    throw new Error(`Knowledge base not found: ${knowledgeBaseId}`);
  return base;
}

async function requireWorkspaceRole(
  service: Pick<WeKnoraService, "authMe" | "workspaceId">,
  allowedRoles: readonly string[],
): Promise<void> {
  const membership = (await service.authMe()).memberships.find(
    ({ tenant_id }) => tenant_id === service.workspaceId,
  );
  if (!membership || !allowedRoles.includes(membership.role))
    throw new WorkspaceAuthorizationError();
}

async function loadKnowledgeCatalog(
  client: WeKnoraService["client"],
  workspaceId: number,
): Promise<KnowledgeCatalog> {
  const files: KnowledgeFileSummary[] = [];
  const ids = new Set<string>();
  const knowledgeBases = (await client.knowledgeBases.list()).filter(
    (knowledgeBase) => knowledgeBase.tenant_id === workspaceId,
  );

  for (const knowledgeBase of knowledgeBases) {
    let page = 1;
    const pageSize = 100;
    while (true) {
      const result = await client.knowledge.list(knowledgeBase.id, { page, pageSize });
      if (result.pageSize <= 0) throw new Error("Weknora knowledge pagination made no progress");
      if (result.data.length === 0 && page * result.pageSize < result.total) {
        throw new Error("Weknora knowledge pagination made no progress");
      }
      for (const knowledge of result.data) {
        if (
          knowledge.tenant_id === workspaceId &&
          knowledge.knowledge_base_id === knowledgeBase.id &&
          knowledge.type === "file" &&
          !ids.has(knowledge.id)
        ) {
          ids.add(knowledge.id);
          files.push(toSummary(knowledge));
        }
      }
      if (page * result.pageSize >= result.total) break;
      page += 1;
    }
  }

  return {
    knowledgeBases: knowledgeBases.map(toKnowledgeBaseDetail),
    files,
  };
}

export function createService(
  client: WeKnoraService["client"],
  workspaceId: number,
  authMe: () => Promise<CurrentUserData>,
): WeKnoraService {
  if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0)
    throw new Error("workspaceId must be a positive safe integer");
  return {
    client,
    workspaceId,
    authMe,
    listKnowledgeBases: async () =>
      (await client.knowledgeBases.list())
        .filter((base) => base.tenant_id === workspaceId)
        .map(toKnowledgeBaseDetail),
    async getKnowledgeBase(id) {
      return toKnowledgeBaseDetail(
        await requireWorkspaceKnowledgeBase(id, { client, workspaceId }),
      );
    },
    async createKnowledgeBase(input) {
      await requireWorkspaceRole({ authMe, workspaceId }, ["owner", "editor"]);
      const base = await client.knowledgeBases.create({ ...input });
      if (base.tenant_id !== workspaceId)
        throw new Error("Invalid WeKnora knowledge base ownership response");
      return toKnowledgeBaseDetail(base);
    },
    async updateKnowledgeBase(id, input) {
      await requireWorkspaceRole({ authMe, workspaceId }, ["owner", "editor"]);
      await requireWorkspaceKnowledgeBase(id, { client, workspaceId });
      const base = await client.knowledgeBases.update(id, { ...input });
      if (base.id !== id || base.tenant_id !== workspaceId)
        throw new Error("Invalid WeKnora knowledge base ownership response");
      return toKnowledgeBaseDetail(base);
    },
    async deleteKnowledgeBase(id) {
      await requireWorkspaceRole({ authMe, workspaceId }, ["owner"]);
      await requireWorkspaceKnowledgeBase(id, { client, workspaceId });
      await client.knowledgeBases.delete(id);
    },
    async toggleKnowledgeBasePin(id) {
      await requireWorkspaceRole({ authMe, workspaceId }, ["owner", "editor"]);
      await requireWorkspaceKnowledgeBase(id, { client, workspaceId });
      const base = await client.knowledgeBases.togglePin(id);
      if (base.id !== id || base.tenant_id !== workspaceId || base.is_pinned === undefined)
        throw new Error("Invalid WeKnora knowledge base ownership response");
      return toKnowledgeBaseDetail(base);
    },
    listKnowledgeCatalog: () => loadKnowledgeCatalog(client, workspaceId),
    async listKnowledgeFiles(): Promise<KnowledgeFileSummary[]> {
      return (await loadKnowledgeCatalog(client, workspaceId)).files;
    },
    async uploadKnowledgeFile(knowledgeBaseId, file): Promise<KnowledgeFileStatus> {
      await requireWorkspaceRole({ authMe, workspaceId }, ["owner", "editor"]);
      await requireWorkspaceKnowledgeBase(knowledgeBaseId, { client, workspaceId });
      const knowledge = await client.knowledge.upload(knowledgeBaseId, {
        file,
        fileName: file.name,
      });
      if (
        knowledge.tenant_id !== workspaceId ||
        knowledge.knowledge_base_id !== knowledgeBaseId ||
        knowledge.type !== "file"
      )
        throw new Error("Invalid WeKnora upload ownership response");
      return toKnowledgeFileStatus(knowledge);
    },
    async deleteKnowledgeFile(knowledgeBaseId, knowledgeId): Promise<void> {
      await requireWorkspaceRole({ authMe, workspaceId }, ["owner", "editor"]);
      await requireWorkspaceKnowledgeBase(knowledgeBaseId, { client, workspaceId });
      const knowledge = await client.knowledge.get(knowledgeId);
      if (
        knowledge.tenant_id !== workspaceId ||
        knowledge.knowledge_base_id !== knowledgeBaseId ||
        knowledge.type !== "file"
      )
        throw new Error(`Document not found: ${knowledgeId}`);
      await client.knowledge.delete(knowledgeId);
    },
    async getKnowledgeFileStatus(knowledgeBaseId, knowledgeId): Promise<KnowledgeFileStatus> {
      await requireWorkspaceKnowledgeBase(knowledgeBaseId, { client, workspaceId });
      const knowledge = await client.knowledge.get(knowledgeId);
      if (
        knowledge.tenant_id !== workspaceId ||
        knowledge.knowledge_base_id !== knowledgeBaseId ||
        knowledge.type !== "file"
      )
        throw new Error(`Document not found: ${knowledgeId}`);
      const status = toKnowledgeFileStatus(knowledge);
      try {
        const spans = await client.knowledge.getSpans(knowledgeId);
        return {
          ...status,
          currentAttempt: spans.current_attempt,
          currentStage: spans.current_stage,
          trace: toKnowledgeProcessingSpan(spans.trace),
        };
      } catch {
        return status;
      }
    },
  };
}

const workspaceRecord = (
  tenant: NonNullable<CurrentUserData["tenant"]>,
  role: string,
): WorkspaceRecord => ({
  id: String(tenant.id),
  name: tenant.name,
  description: tenant.description,
  status: tenant.status,
  role,
  business: tenant.business,
  storageQuota: tenant.storage_quota,
  storageUsed: tenant.storage_used,
  createdAt: tenant.created_at,
  updatedAt: tenant.updated_at,
});

export class RequestWeKnoraManager {
  private readonly session: WeKnoraSession;

  constructor(private readonly principal: WeKnoraPrincipal) {
    this.session = createRequestWeKnoraSession(principal);
  }

  async getCurrentUser(): Promise<CurrentUserData> {
    const current = await this.session.client.auth.me();
    if (current.user.id !== this.principal.userId) throw new Error("Authenticated user mismatch");
    return current;
  }

  async getWorkspaceService(workspaceId: number): Promise<WeKnoraService> {
    const current = await this.getCurrentUser();
    if (!current.memberships.some(({ tenant_id }) => tenant_id === workspaceId))
      throw new Error(`Workspace not found: ${workspaceId}`);
    const client = await this.session.switchWorkspace(workspaceId);
    const scoped = await client.auth.me();
    if (
      scoped.user.id !== this.principal.userId ||
      scoped.tenant?.id !== workspaceId ||
      !scoped.memberships.some(({ tenant_id }) => tenant_id === workspaceId)
    )
      throw new Error(`Workspace not found: ${workspaceId}`);
    return createService(client, workspaceId, () => client.auth.me());
  }

  async getWorkspaceDirectory(): Promise<WorkspaceBootstrap> {
    const current = await this.getCurrentUser();
    const records: WorkspaceRecord[] = [];
    for (const membership of current.memberships) {
      try {
        const service = await this.getWorkspaceService(membership.tenant_id);
        const scoped = await service.authMe();
        if (scoped.user.id !== this.principal.userId)
          throw new Error("Authenticated user mismatch");
        if (scoped.tenant?.id === membership.tenant_id)
          records.push(workspaceRecord(scoped.tenant, membership.role));
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith("Workspace not found:"))
          throw error;
      }
    }
    const activeWorkspaceId = records.some((record) => record.id === String(current.tenant?.id))
      ? String(current.tenant?.id)
      : (records[0]?.id ?? null);
    return {
      user: {
        id: current.user.id,
        username: current.user.username,
        email: current.user.email,
        avatar: current.user.avatar,
        canAccessAllWorkspaces: current.user.can_access_all_tenants,
        isSystemAdmin: current.user.is_system_admin,
      },
      activeWorkspaceId,
      workspaces: records,
      tenantRequired: current.tenant_required,
      canCreateWorkspace: current.capabilities.can_create_tenant,
    };
  }
}

export function createRequestWeKnoraSession(
  principal: Pick<WeKnoraPrincipal, "tokenProvider">,
): WeKnoraSession {
  return new WeKnoraSession({ baseUrl: baseUrl(), tokenStore: principal.tokenProvider });
}

export async function loginWeKnora(email: string, password: string): Promise<WeKnoraLoginResult> {
  const tokenStore = new MemoryTokenStore();
  const session = new WeKnoraSession({ baseUrl: baseUrl(), tokenStore });
  const login = await session.login({ email, password });
  const accessToken = await tokenStore.getAccessToken();
  const refreshToken = await tokenStore.getRefreshToken();
  if (!login.success || !accessToken || !refreshToken) throw new Error("Invalid credentials");
  const currentUser = await session.client.auth.me();
  return { currentUser, accessToken, refreshToken, tokenProvider: tokenStore };
}

export function createRequestWeKnoraManager(principal: WeKnoraPrincipal): RequestWeKnoraManager {
  return new RequestWeKnoraManager(principal);
}

export async function getWorkspaceServiceForPrincipal(
  principal: WeKnoraPrincipal,
  workspaceId: number,
): Promise<WeKnoraService> {
  return createRequestWeKnoraManager(principal).getWorkspaceService(workspaceId);
}

export async function getWorkspaceDirectoryForPrincipal(
  principal: WeKnoraPrincipal,
): Promise<WorkspaceBootstrap> {
  return createRequestWeKnoraManager(principal).getWorkspaceDirectory();
}
