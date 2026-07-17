import { api } from "@/lib/http";
import type {
  ApiEnvelope,
  MockUserSummary,
  OrganizationMember,
  SharePermission,
  Tenant,
  WorkspaceRecord,
} from "@/shared/contracts";

const unwrap = async <T>(request: Promise<Response>): Promise<T> => {
  const response = await request;
  const body = (await response.json()) as ApiEnvelope<T> | { success: false; error: string };
  if (!response.ok || !body.success) throw new Error(body.success ? "Request failed" : body.error);
  return body.data;
};
interface TenantList {
  items: Tenant[];
}
interface MemberList {
  members: OrganizationMember[];
  total: number;
}
const organizationId = (tenantId: number) => `org-${tenantId}`;
const knowledgeBaseId = (tenantId: number) => `kb-${tenantId}`;
export interface WorkspaceGateway {
  list(): Promise<WorkspaceRecord[]>;
  create(input: { name: string; description?: string }): Promise<WorkspaceRecord>;
  update(id: string, input: { name?: string; description?: string }): Promise<WorkspaceRecord>;
  delete(id: string): Promise<void>;
  members(workspace: WorkspaceRecord): Promise<OrganizationMember[]>;
  searchUsers(workspace: WorkspaceRecord, query: string): Promise<MockUserSummary[]>;
  grant(workspace: WorkspaceRecord, userId: string, permission: SharePermission): Promise<void>;
  updateAccess(
    workspace: WorkspaceRecord,
    userId: string,
    permission: SharePermission,
  ): Promise<void>;
  remove(workspace: WorkspaceRecord, userId: string): Promise<void>;
}
export const createMockWorkspaceGateway = (actorId = "mock-user-owner"): WorkspaceGateway => {
  const options = { headers: { "X-Mock-User-ID": actorId } };
  const record = async (tenant: Tenant): Promise<WorkspaceRecord> => {
    const org = organizationId(tenant.id);
    const { members } = await unwrap<MemberList>(
      api.get(`api/v1/organizations/${org}/members`, options),
    );
    const actor = members.find((member) => member.user_id === actorId);
    if (!actor) throw new Error("Workspace membership missing");
    return {
      ...tenant,
      id: String(tenant.id),
      organizationId: org,
      defaultKnowledgeBaseId: knowledgeBaseId(tenant.id),
      myRole: actor.role,
    };
  };
  const createShare = async (
    workspace: WorkspaceRecord,
    permission: SharePermission,
  ): Promise<void> => {
    await unwrap(
      api.post(`api/v1/knowledge-bases/${workspace.defaultKnowledgeBaseId}/shares`, {
        ...options,
        json: { organization_id: workspace.organizationId, permission },
      }),
    );
  };
  return {
    list: async () => {
      const data = await unwrap<TenantList>(api.get("api/v1/tenants", options));
      return Promise.all(data.items.map(record));
    },
    create: async (input) =>
      record(await unwrap<Tenant>(api.post("api/v1/tenants", { ...options, json: input }))),
    update: async (id, input) =>
      record(await unwrap<Tenant>(api.put(`api/v1/tenants/${id}`, { ...options, json: input }))),
    delete: async (id) => {
      await unwrap<unknown>(api.delete(`api/v1/tenants/${id}`, options));
    },
    members: async (workspace) => {
      const data = await unwrap<MemberList>(
        api.get(`api/v1/organizations/${workspace.organizationId}/members`, options),
      );
      return data.members;
    },
    searchUsers: (workspace, query) =>
      query
        ? unwrap(
            api.get(
              `api/v1/organizations/${workspace.organizationId}/search-users?${new URLSearchParams({ q: query })}`,
              options,
            ),
          )
        : Promise.resolve([]),
    grant: async (workspace, userId, permission) => {
      await unwrap(
        api.post(`api/v1/organizations/${workspace.organizationId}/invite`, {
          ...options,
          json: { user_id: userId, role: permission },
        }),
      );
      await createShare(workspace, permission);
    },
    updateAccess: async (workspace, userId, permission) => {
      await unwrap(
        api.put(`api/v1/organizations/${workspace.organizationId}/members/${userId}`, {
          ...options,
          json: { role: permission },
        }),
      );
    },
    remove: async (workspace, userId) => {
      await unwrap(
        api.delete(`api/v1/organizations/${workspace.organizationId}/members/${userId}`, options),
      );
    },
  };
};
