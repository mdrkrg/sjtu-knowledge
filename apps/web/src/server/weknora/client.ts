import {
  type CurrentUserData,
  type Knowledge,
  type TokenProvider,
  type WeKnoraApiError,
  type WeKnoraClient,
  WeKnoraSession,
} from "@sjtu-knowledge/weknora-sdk";
import type {
  KnowledgeCatalog,
  KnowledgeFileSummary,
  WorkspaceBootstrap,
  WorkspaceRecord,
} from "@/shared/contracts";

export type { WeKnoraApiError };

export interface WeKnoraService {
  client: Pick<WeKnoraClient, "knowledgeBases" | "knowledge" | "search" | "chat">;
  workspaceId: number;
  authMe(): Promise<CurrentUserData>;
  listKnowledgeCatalog(): Promise<KnowledgeCatalog>;
  listKnowledgeFiles(): Promise<KnowledgeFileSummary[]>;
}

export type { WorkspaceBootstrap, WorkspaceRecord } from "@/shared/contracts";

const configurationError =
  "WEKNORA_BASE_URL, WEKNORA_EMAIL, and WEKNORA_PASSWORD must be configured";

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

let configuredService: Promise<WeKnoraService> | null = null;

function toSummary(knowledge: Knowledge): KnowledgeFileSummary {
  return {
    id: knowledge.id,
    name: knowledge.title || knowledge.file_name || knowledge.id,
    fileType: knowledge.file_type,
    sizeBytes: knowledge.file_size,
    knowledgeBaseId: knowledge.knowledge_base_id,
    parseStatus: knowledge.parse_status,
    enableStatus: knowledge.enable_status,
    filePath: knowledge.file_path,
  };
}

async function loadKnowledgeCatalog(
  client: WeKnoraService["client"],
  workspaceId: number,
): Promise<KnowledgeCatalog> {
  const files: KnowledgeFileSummary[] = [];
  const ids = new Set<string>();
  const knowledgeBases = (await client.knowledgeBases.list()).filter(
    (knowledgeBase) => workspaceId === 0 || knowledgeBase.tenant_id === workspaceId,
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
          (workspaceId === 0 || knowledge.tenant_id === workspaceId) &&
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
    knowledgeBases: knowledgeBases.map(({ id, name }) => ({ id, name })),
    files,
  };
}

function createService(
  client: WeKnoraService["client"],
  workspaceId: number,
  authMe: () => Promise<CurrentUserData>,
): WeKnoraService {
  return {
    client,
    workspaceId,
    authMe,
    listKnowledgeCatalog: () => loadKnowledgeCatalog(client, workspaceId),
    async listKnowledgeFiles(): Promise<KnowledgeFileSummary[]> {
      return (await loadKnowledgeCatalog(client, workspaceId)).files;
    },
  };
}

export function createWeKnoraService(
  client: Pick<WeKnoraClient, "knowledgeBases" | "knowledge" | "search" | "chat">,
): WeKnoraService {
  return createService(client, 0, async () => {
    throw new Error("Workspace session metadata is unavailable");
  });
}

async function configuredSessionService(): Promise<WeKnoraService> {
  if (!configuredService) {
    const {
      WEKNORA_BASE_URL: baseUrl,
      WEKNORA_EMAIL: email,
      WEKNORA_PASSWORD: password,
    } = process.env;
    if (!baseUrl || !email || !password) throw new Error(configurationError);

    const session = new WeKnoraSession({ baseUrl, tokenStore: new MemoryTokenStore() });
    configuredService = session.login({ email, password }).then(
      () => createService(session.client, 0, () => session.client.auth.me()),
      (error) => {
        configuredService = null;
        throw error;
      },
    );
  }
  return configuredService;
}

export async function getCurrentUser(): Promise<CurrentUserData> {
  return (await configuredSessionService()).authMe();
}

export async function getWorkspaceService(workspaceId: number): Promise<WeKnoraService> {
  const service = await configuredSessionService();
  const current = await service.authMe();
  if (!current.memberships.some(({ tenant_id }) => tenant_id === workspaceId))
    throw new Error(`Workspace not found: ${workspaceId}`);
  return createService(service.client, workspaceId, service.authMe);
}

export async function getWorkspaceDirectory(): Promise<WorkspaceBootstrap> {
  const current = await getCurrentUser();
  const membershipById = new Map(
    current.memberships.map((membership) => [membership.tenant_id, membership]),
  );
  const workspaces: WorkspaceRecord[] = current.tenant
    ? [
        {
          id: String(current.tenant.id),
          name: current.tenant.name,
          description: current.tenant.description,
          status: current.tenant.status,
          role: membershipById.get(current.tenant.id)?.role ?? "member",
          business: current.tenant.business,
          storageQuota: current.tenant.storage_quota,
          storageUsed: current.tenant.storage_used,
          createdAt: current.tenant.created_at,
          updatedAt: current.tenant.updated_at,
        },
      ]
    : [];
  return {
    user: {
      id: current.user.id,
      username: current.user.username,
      email: current.user.email,
      avatar: current.user.avatar,
      canAccessAllWorkspaces: current.user.can_access_all_tenants,
      isSystemAdmin: current.user.is_system_admin,
    },
    activeWorkspaceId: current.tenant ? String(current.tenant.id) : null,
    workspaces,
    tenantRequired: current.tenant_required,
    canCreateWorkspace: current.capabilities.can_create_tenant,
  };
}

export async function getConfiguredWeKnoraService(): Promise<WeKnoraService> {
  return configuredSessionService();
}
