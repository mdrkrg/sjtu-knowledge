import { WeKnoraApiError, WeKnoraClient } from "@sjtu-knowledge/weknora-sdk";
import type {
  WeKnoraDataSourceInput,
  WeKnoraGateway,
  WeKnoraMember,
  WeKnoraSyncLogEntry,
  WeKnoraTenantRole,
} from "../weknora.ts";
import { WeKnoraBindingError } from "../weknora.ts";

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
  async deleteTenant(tenantId: string): Promise<void> {
    await this.client.withWorkspace(Number(tenantId)).workspaces.delete();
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
    // The tenant-scoped client carries the X-Tenant-ID header the platform
    // key requires on every non-system request.
    const kb = await this.client.withWorkspace(Number(tenantId)).knowledgeBases.create({ name });
    return { id: kb.id };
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

  async pushLtiBinding(registrationId: number, externalUid: string, userId: string): Promise<void> {
    try {
      await this.client.lti.pushBinding({
        registration_id: registrationId,
        external_uid: externalUid,
        user_id: userId,
      });
    } catch (error) {
      if (error instanceof WeKnoraApiError) {
        // Auth/capability and throttling failures heal once the operator or
        // WeKnora recovers, so they retry like 5xx instead of being marked.
        const transient =
          error.status >= 500 ||
          error.status === 401 ||
          error.status === 403 ||
          error.status === 408 ||
          error.status === 429;
        if (transient) throw error;
        throw new WeKnoraBindingError(
          `lti binding rejected with ${error.status}: ${error.message}`,
          true,
        );
      }
      throw error;
    }
  }
}
