import { WeKnoraApiError, WeKnoraClient } from "@sjtu-knowledge/weknora-sdk";
import type {
  WeKnoraDataSourceInput,
  WeKnoraGateway,
  WeKnoraMember,
  WeKnoraSyncLogEntry,
  WeKnoraTenantRole,
} from "../weknora.ts";

/**
 * WeKnora control-plane gateway over the SDK, driven by the platform API
 * key. Tenant-scoped calls carry the X-Tenant-ID header; system user
 * creation and tenant creation are the documented exceptions.
 */

/** Requested tenant search page size; the backend caps page_size at 100. */
const TENANT_SEARCH_PAGE_SIZE = 100;
/** Search pages to walk before giving up on a pathological result set. */
const TENANT_SEARCH_MAX_PAGES = 10;

/** The first item whose name matches exactly, or null when none does. */
function exactNameMatch<T extends { name: string }>(items: readonly T[], name: string): T | null {
  return items.find((item) => item.name === name) ?? null;
}

interface HttpWeKnoraGatewayConfig {
  baseUrl: string;
  settings: {
    platformApiKey: string;
    embeddingModelId: string;
    summaryModelId: string;
  };
}

export class HttpWeKnoraGateway implements WeKnoraGateway {
  private readonly client: WeKnoraClient;
  private readonly settings: HttpWeKnoraGatewayConfig["settings"];

  constructor(config: HttpWeKnoraGatewayConfig) {
    this.settings = config.settings;
    this.client = new WeKnoraClient({
      baseUrl: config.baseUrl,
      apiKey: config.settings.platformApiKey,
    });
  }

  async createTenant(name: string): Promise<{ id: string }> {
    const tenant = await this.client.tenants.create(name);
    return { id: String(tenant.id) };
  }

  async findTenantByName(name: string): Promise<{ id: string } | null> {
    for (let page = 1; page <= TENANT_SEARCH_MAX_PAGES; page++) {
      const result = await this.client.tenants.search({
        keyword: name,
        page,
        pageSize: TENANT_SEARCH_PAGE_SIZE,
      });
      const match = exactNameMatch(result.items, name);
      if (match !== null) return { id: String(match.id) };
      if (result.items.length === 0 || page * result.page_size >= result.total) return null;
    }
    return null;
  }

  async deleteTenant(tenantId: string): Promise<void> {
    try {
      await this.client.withWorkspace(Number(tenantId)).workspaces.delete();
    } catch (error) {
      // Deleting a missing tenant is the success case for a retry: a previous
      // attempt may have landed before the mapping was recorded.
      if (error instanceof WeKnoraApiError && error.status === 404) return;
      throw error;
    }
  }

  async deleteKnowledgeBase(tenantId: string, kbId: string): Promise<void> {
    try {
      await this.client.withWorkspace(Number(tenantId)).knowledgeBases.delete(kbId);
    } catch (error) {
      // Deleting a missing knowledge base is the success case for a retry.
      if (error instanceof WeKnoraApiError && error.status === 404) return;
      throw error;
    }
  }

  async ensureUser(email: string, username: string): Promise<{ userId: string }> {
    // A duplicate resolves idempotently with 200 and the existing user only
    // when both email and username match; a partial identity conflict is a
    // hard 409 and reaches the dlq like any other failure.
    const result = await this.client.system.createUser({ username, email });
    return { userId: String(result.user.id) };
  }

  async addMember(
    tenantId: string,
    input: { email: string; role: "admin" | "viewer" },
  ): Promise<{ userId: string }> {
    const member = await this.client.tenants.addMember(tenantId, input);
    return { userId: String(member.user_id) };
  }

  async listMembers(tenantId: string): Promise<WeKnoraMember[]> {
    const members = await this.client.tenants.members(tenantId);
    return members.map((member) => ({
      userId: String(member.user_id),
      email: member.email,
      role: member.role as WeKnoraTenantRole,
    }));
  }

  async removeMember(tenantId: string, userId: string): Promise<void> {
    await this.client.tenants.removeMember(tenantId, userId);
  }

  async createKnowledgeBase(tenantId: string, name: string): Promise<{ id: string }> {
    const embeddingModelId = this.settings.embeddingModelId.trim();
    const summaryModelId = this.settings.summaryModelId.trim();
    if (!embeddingModelId) {
      throw new Error("WEKNORA_KB_EMBEDDING_MODEL_ID is required to create a knowledge base");
    }
    if (!summaryModelId) {
      throw new Error("WEKNORA_KB_SUMMARY_MODEL_ID is required to create a knowledge base");
    }
    // The tenant-scoped client carries the X-Tenant-ID header the platform
    // key requires on every non-system request.
    const kb = await this.client.withWorkspace(Number(tenantId)).knowledgeBases.create({
      name,
      embedding_model_id: embeddingModelId,
      summary_model_id: summaryModelId,
    });
    return { id: kb.id };
  }

  async findKnowledgeBaseByName(tenantId: string, name: string): Promise<{ id: string } | null> {
    const knowledgeBases = await this.client.withWorkspace(Number(tenantId)).knowledgeBases.list();
    const match = exactNameMatch(knowledgeBases, name);
    if (match !== null && (!match.embedding_model_id?.trim() || !match.summary_model_id?.trim())) {
      throw new Error(
        `Cannot adopt knowledge base ${match.id}: set its embedding_model_id and summary_model_id in WeKnora before retrying provisioning`,
      );
    }
    return match === null ? null : { id: match.id };
  }

  async createDataSource(tenantId: string, input: WeKnoraDataSourceInput): Promise<{ id: string }> {
    const ds = await this.client.withWorkspace(Number(tenantId)).dataSources.create({
      type: input.type,
      name: input.name,
      knowledge_base_id: input.knowledgeBaseId,
      config: { resource_ids: input.resourceIds },
      sync_mode: input.syncMode,
      sync_schedule: input.syncSchedule,
      sync_deletions: input.syncDeletions,
    });
    return { id: ds.id };
  }

  async findDataSourceByName(
    tenantId: string,
    knowledgeBaseId: string,
    name: string,
  ): Promise<{ id: string } | null> {
    const dataSources = await this.client
      .withWorkspace(Number(tenantId))
      .dataSources.list(knowledgeBaseId);
    const match = exactNameMatch(dataSources, name);
    return match === null ? null : { id: match.id };
  }

  async putCredentials(
    tenantId: string,
    dataSourceId: string,
    credentials: Record<string, unknown>,
  ): Promise<void> {
    // WeKnora validates the credentials against Canvas synchronously before
    // persisting them, so the write needs room beyond the default 30s.
    await this.client
      .withWorkspace(Number(tenantId))
      .dataSources.putCredentials(
        dataSourceId,
        credentials as { access_token: string; refresh_token: string },
        { timeout: 120_000 },
      );
  }

  async clearCredentials(tenantId: string, dataSourceId: string): Promise<void> {
    try {
      await this.client.withWorkspace(Number(tenantId)).dataSources.clearCredentials(dataSourceId);
    } catch (error) {
      // A missing datasource cannot hold credentials; treat the wipe as done.
      if (error instanceof WeKnoraApiError && error.status === 404) return;
      throw error;
    }
  }

  async triggerSync(tenantId: string, dataSourceId: string): Promise<void> {
    await this.client.withWorkspace(Number(tenantId)).dataSources.triggerSync(dataSourceId);
  }

  async pauseDataSource(tenantId: string, dataSourceId: string): Promise<void> {
    await this.client.withWorkspace(Number(tenantId)).dataSources.pause(dataSourceId);
  }

  async resumeDataSource(tenantId: string, dataSourceId: string): Promise<void> {
    await this.client.withWorkspace(Number(tenantId)).dataSources.resume(dataSourceId);
  }

  async listSyncLogs(
    tenantId: string,
    dataSourceId: string,
    limit: number,
  ): Promise<WeKnoraSyncLogEntry[]> {
    const logs = await this.client
      .withWorkspace(Number(tenantId))
      .dataSources.listSyncLogs(dataSourceId, { limit });
    return logs.map((log) => ({
      status: log.status as WeKnoraSyncLogEntry["status"],
      // WeKnora writes an empty string when a run succeeded.
      errorMessage: log.error_message === "" ? null : log.error_message,
      startedAt: new Date(log.started_at),
      finishedAt: log.finished_at ? new Date(log.finished_at) : null,
    }));
  }
}
