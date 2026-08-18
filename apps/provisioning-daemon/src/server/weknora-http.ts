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
export class HttpWeKnoraGateway implements WeKnoraGateway {
  private readonly client: WeKnoraClient;

  constructor(config: { baseUrl: string; platformApiKey: string }) {
    this.client = new WeKnoraClient({
      baseUrl: config.baseUrl,
      apiKey: config.platformApiKey,
    });
  }

  async createTenant(name: string): Promise<{ id: string }> {
    const tenant = await this.client.tenants.create(name);
    return { id: String(tenant.id) };
  }

  async ensureUser(email: string, username: string): Promise<{ userId: string }> {
    try {
      await this.client.system.createUser({ username, email });
    } catch (error) {
      // A duplicate email is rejected with 400; the user already exists and
      // the caller only needs the id from the subsequent addMember call.
      if (!(error instanceof WeKnoraApiError && error.status === 400)) throw error;
    }
    return { userId: "" };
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

  async createKnowledgeBase(name: string): Promise<{ id: string }> {
    const kb = await this.client.knowledgeBases.create({ name });
    return { id: kb.id };
  }

  async createDataSource(input: WeKnoraDataSourceInput): Promise<{ id: string }> {
    const ds = await this.client.dataSources.create({
      type: input.type,
      knowledge_base_id: input.knowledgeBaseId,
      config: { resource_ids: input.resourceIds },
      sync_mode: input.syncMode,
      sync_schedule: input.syncSchedule,
      sync_deletions: input.syncDeletions,
    });
    return { id: ds.id };
  }

  async putCredentials(dataSourceId: string, credentials: Record<string, unknown>): Promise<void> {
    await this.client.dataSources.putCredentials(
      dataSourceId,
      credentials as { access_token: string; refresh_token: string },
    );
  }

  async triggerSync(dataSourceId: string): Promise<void> {
    await this.client.dataSources.triggerSync(dataSourceId);
  }

  async pauseDataSource(dataSourceId: string): Promise<void> {
    await this.client.dataSources.pause(dataSourceId);
  }

  async resumeDataSource(dataSourceId: string): Promise<void> {
    await this.client.dataSources.resume(dataSourceId);
  }

  async listSyncLogs(dataSourceId: string, limit: number): Promise<WeKnoraSyncLogEntry[]> {
    const logs = await this.client.dataSources.listSyncLogs(dataSourceId, { limit });
    return logs.map((log) => ({
      status: log.status as WeKnoraSyncLogEntry["status"],
      // WeKnora writes an empty string when a run succeeded.
      errorMessage: log.error_message === "" ? null : log.error_message,
    }));
  }
}
