import { WeKnoraApiError, WeKnoraClient } from "@sjtu-knowledge/weknora-sdk";
import type {
  WeKnoraDataSourceInput,
  WeKnoraGateway,
  WeKnoraMember,
  WeKnoraResourceInput,
  WeKnoraSyncLogEntry,
  WeKnoraTenantRole,
} from "../weknora.ts";

/**
 * WeKnora control-plane gateway over the SDK, driven by the platform API
 * key. Tenant-scoped calls carry the X-Tenant-ID header; system user
 * creation and tenant creation are the documented exceptions.
 */

async function orMissing<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof WeKnoraApiError && error.status === 404) return null;
    throw error;
  }
}

function resourceId(resource: { id: string | number; external_id?: string }, expected: string) {
  if (resource.external_id !== expected)
    throw new Error("WeKnora returned a mismatched external_id");
  return { id: String(resource.id) };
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

  async createTenant(input: WeKnoraResourceInput): Promise<{ id: string }> {
    // POST /tenants binds name and description. The root client carries no
    // X-Tenant-ID header, which the creation endpoint requires to be absent.
    const tenant = await this.client.tenants.create({
      external_id: input.externalId,
      name: input.name,
      description: input.description,
    });
    return resourceId(tenant, input.externalId);
  }

  async findTenantByExternalId(externalId: string): Promise<{ id: string } | null> {
    const tenant = await orMissing(this.client.tenants.getByExternalId(externalId));
    return tenant === null ? null : { id: String(tenant.id) };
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

  async createKnowledgeBase(
    tenantId: string,
    input: WeKnoraResourceInput,
  ): Promise<{ id: string }> {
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
      name: input.name,
      external_id: input.externalId,
      description: input.description,
      embedding_model_id: embeddingModelId,
      summary_model_id: summaryModelId,
    });
    return resourceId(kb, input.externalId);
  }

  async findKnowledgeBaseByExternalId(
    tenantId: string,
    externalId: string,
  ): Promise<{ id: string } | null> {
    const match = await orMissing(
      this.client.withWorkspace(Number(tenantId)).knowledgeBases.getByExternalId(externalId),
    );
    if (match !== null && (!match.embedding_model_id?.trim() || !match.summary_model_id?.trim())) {
      throw new Error(
        `Cannot adopt knowledge base ${match.id}: set its embedding_model_id and summary_model_id in WeKnora before retrying provisioning`,
      );
    }
    return match === null ? null : resourceId(match, externalId);
  }

  async createDataSource(tenantId: string, input: WeKnoraDataSourceInput): Promise<{ id: string }> {
    const ds = await this.client.withWorkspace(Number(tenantId)).dataSources.create({
      type: input.type,
      name: input.name,
      external_id: input.externalId,
      knowledge_base_id: input.knowledgeBaseId,
      config: { resource_ids: input.resourceIds },
      sync_mode: input.syncMode,
      sync_schedule: input.syncSchedule,
      sync_deletions: input.syncDeletions,
    });
    return resourceId(ds, input.externalId);
  }

  async findDataSourceByExternalId(
    tenantId: string,
    knowledgeBaseId: string,
    externalId: string,
  ): Promise<{ id: string } | null> {
    const match = await orMissing(
      this.client
        .withWorkspace(Number(tenantId))
        .dataSources.getByExternalId(knowledgeBaseId, externalId),
    );
    return match === null ? null : resourceId(match, externalId);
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
