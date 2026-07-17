import { encodePath, type HttpClient, type RequestOptions, searchParams } from "./http.js";
import type { KnowledgeBase } from "./knowledge-bases.js";

/** Organization member RBAC role. */
export type OrganizationRole = "owner" | "admin" | "editor" | "viewer";
/** Permission assigned to a knowledge-base or Agent share. */
export type SharePermission = "viewer" | "editor";

/** Product workspace backed by a WeKnora Organization. */
export interface Organization {
  id: string;
  name: string;
  description: string;
  avatar?: string;
  owner_id: string;
  invite_code?: string;
  invite_code_expires_at?: string | null;
  invite_code_validity_days: number;
  require_approval: boolean;
  searchable: boolean;
  member_limit: number;
  member_count?: number;
  share_count?: number;
  agent_share_count?: number;
  pending_join_request_count?: number;
  is_owner?: boolean;
  my_role?: OrganizationRole;
  has_pending_upgrade?: boolean;
  created_at: string;
  updated_at: string;
}

/** Organization workspace creation settings. */
export interface CreateOrganizationInput {
  name: string;
  description?: string;
  avatar?: string;
  invite_code_validity_days?: number;
  member_limit?: number;
}

/** Mutable Organization workspace settings. */
export type UpdateOrganizationInput = Partial<CreateOrganizationInput> & {
  require_approval?: boolean;
  searchable?: boolean;
};

/** Organization membership and assigned workspace role. */
export interface OrganizationMember {
  id: string;
  user_id: string;
  username: string;
  email: string;
  avatar: string;
  role: OrganizationRole;
  tenant_id: number;
  joined_at: string;
}

/** User returned by Organization invitation search. */
export interface UserSummary {
  id: string;
  username: string;
  email: string;
  avatar: string;
}

/** Knowledge-base to Organization sharing relation. */
export interface KnowledgeBaseShare {
  id: string;
  knowledge_base_id: string;
  knowledge_base_name?: string;
  knowledge_base_type?: string;
  knowledge_count?: number;
  chunk_count?: number;
  organization_id: string;
  organization_name?: string;
  shared_by_user_id: string;
  shared_by_username?: string;
  source_tenant_id: number;
  permission: SharePermission;
  my_role_in_org?: OrganizationRole;
  my_permission?: SharePermission;
  created_at: string;
}

/** Agent to Organization sharing relation and optional capability summary. */
export interface AgentShare {
  id: string;
  agent_id: string;
  agent_name?: string;
  agent_avatar?: string;
  organization_id: string;
  organization_name?: string;
  shared_by_user_id: string;
  shared_by_username?: string;
  source_tenant_id: number;
  permission: SharePermission;
  my_role_in_org?: OrganizationRole;
  my_permission?: SharePermission;
  created_at: string;
  scope_kb?: string;
  scope_kb_count?: number;
  scope_web_search?: boolean;
  scope_mcp?: string;
}

/** Knowledge-base item in an Organization workspace view. */
export interface SharedKnowledgeBase {
  knowledge_base: Pick<KnowledgeBase, "id" | "name" | "type"> & Partial<KnowledgeBase>;
  share_id: string;
  organization_id: string;
  org_name: string;
  permission: SharePermission;
  source_tenant_id: number;
  shared_at: string;
  is_mine?: boolean;
  source_from_agent?: { agent_id: string; agent_name: string; kb_selection_mode: string };
}

/** Agent item in an Organization workspace view. */
export interface SharedAgent {
  agent: { id: string; name: string; [key: string]: unknown };
  share_id: string;
  organization_id: string;
  org_name: string;
  permission: SharePermission;
  source_tenant_id: number;
  shared_at: string;
  shared_by_user_id?: string;
  shared_by_username?: string;
  disabled_by_me?: boolean;
  is_mine?: boolean;
}

/**
 * Organization CRUD, member RBAC, and knowledge-base/Agent sharing APIs.
 * See the SDK README sections "Workspace 管理" and "Organization 管理".
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
 */
export class OrganizationsApi {
  constructor(private readonly http: HttpClient) {}

  /**
   * Create an Organization workspace.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  create(input: CreateOrganizationInput, options?: RequestOptions): Promise<Organization> {
    return this.http.data("organizations", { method: "post", json: input, ...options });
  }

  /**
   * List Organizations joined by the current user.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async list(options?: RequestOptions): Promise<Organization[]> {
    const data = await this.http.data<{ organizations: Organization[] }>("organizations", options);
    return data.organizations;
  }

  /**
   * Get Organization details and the current user's role.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  get(id: string, options?: RequestOptions): Promise<Organization> {
    return this.http.data(`organizations/${encodePath(id)}`, options);
  }

  /**
   * Update Organization settings.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  update(
    id: string,
    input: UpdateOrganizationInput,
    options?: RequestOptions,
  ): Promise<Organization> {
    return this.http.data(`organizations/${encodePath(id)}`, {
      method: "put",
      json: input,
      ...options,
    });
  }

  /**
   * Delete an Organization and its membership/share records.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  delete(id: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`organizations/${encodePath(id)}`, { method: "delete", ...options });
  }

  /**
   * List Organization members and roles.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async members(id: string, options?: RequestOptions): Promise<OrganizationMember[]> {
    const data = await this.http.data<{ members: OrganizationMember[] }>(
      `organizations/${encodePath(id)}/members`,
      options,
    );
    return data.members;
  }

  /**
   * Search users who can be invited to an Organization.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  searchUsers(
    id: string,
    query: string,
    limit = 10,
    options?: RequestOptions,
  ): Promise<UserSummary[]> {
    return this.http.data(`organizations/${encodePath(id)}/search-users`, {
      searchParams: searchParams({ q: query, limit }),
      ...options,
    });
  }

  /**
   * Invite a user directly with an admin, editor, or viewer role.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  invite(
    id: string,
    userId: string,
    role: Exclude<OrganizationRole, "owner">,
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void(`organizations/${encodePath(id)}/invite`, {
      method: "post",
      json: { user_id: userId, role },
      ...options,
    });
  }

  /**
   * Change an Organization member role.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  updateMemberRole(
    id: string,
    userId: string,
    role: Exclude<OrganizationRole, "owner">,
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void(`organizations/${encodePath(id)}/members/${encodePath(userId)}`, {
      method: "put",
      json: { role },
      ...options,
    });
  }

  /**
   * Remove a non-owner member from an Organization.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  removeMember(id: string, userId: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`organizations/${encodePath(id)}/members/${encodePath(userId)}`, {
      method: "delete",
      ...options,
    });
  }

  /**
   * Share a Tenant-owned knowledge base to an Organization.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  shareKnowledgeBase(
    knowledgeBaseId: string,
    organizationId: string,
    permission: SharePermission,
    options?: RequestOptions,
  ): Promise<KnowledgeBaseShare> {
    return this.http.data(`knowledge-bases/${encodePath(knowledgeBaseId)}/shares`, {
      method: "post",
      json: { organization_id: organizationId, permission },
      ...options,
    });
  }

  /**
   * List Organization shares created for a knowledge base.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async knowledgeBaseShares(
    knowledgeBaseId: string,
    options?: RequestOptions,
  ): Promise<KnowledgeBaseShare[]> {
    const data = await this.http.data<{ shares: KnowledgeBaseShare[] }>(
      `knowledge-bases/${encodePath(knowledgeBaseId)}/shares`,
      options,
    );
    return data.shares;
  }

  /**
   * Update a knowledge-base share permission.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  updateKnowledgeBaseShare(
    knowledgeBaseId: string,
    shareId: string,
    permission: SharePermission,
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void(
      `knowledge-bases/${encodePath(knowledgeBaseId)}/shares/${encodePath(shareId)}`,
      { method: "put", json: { permission }, ...options },
    );
  }

  /**
   * Remove a knowledge-base share.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  removeKnowledgeBaseShare(
    knowledgeBaseId: string,
    shareId: string,
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void(
      `knowledge-bases/${encodePath(knowledgeBaseId)}/shares/${encodePath(shareId)}`,
      { method: "delete", ...options },
    );
  }

  /**
   * List knowledge-base share records received by an Organization.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async organizationKnowledgeBaseShares(
    organizationId: string,
    options?: RequestOptions,
  ): Promise<KnowledgeBaseShare[]> {
    const data = await this.http.data<{ shares: KnowledgeBaseShare[] }>(
      `organizations/${encodePath(organizationId)}/shares`,
      options,
    );
    return data.shares;
  }

  /**
   * List the Organization knowledge-base workspace view, or all shares when no ID is supplied.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  sharedKnowledgeBases(
    organizationId?: string,
    options?: RequestOptions,
  ): Promise<SharedKnowledgeBase[]> {
    const path = organizationId
      ? `organizations/${encodePath(organizationId)}/shared-knowledge-bases`
      : "shared-knowledge-bases";
    return this.http.data(path, options);
  }

  /**
   * Share a Tenant-owned Agent to an Organization.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  shareAgent(
    agentId: string,
    organizationId: string,
    permission: SharePermission,
    options?: RequestOptions,
  ): Promise<AgentShare> {
    return this.http.data(`agents/${encodePath(agentId)}/shares`, {
      method: "post",
      json: { organization_id: organizationId, permission },
      ...options,
    });
  }

  /**
   * List Organization shares created for an Agent.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async agentShares(agentId: string, options?: RequestOptions): Promise<AgentShare[]> {
    const data = await this.http.data<{ shares: AgentShare[] }>(
      `agents/${encodePath(agentId)}/shares`,
      options,
    );
    return data.shares;
  }

  /**
   * Remove an Agent share.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  removeAgentShare(agentId: string, shareId: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`agents/${encodePath(agentId)}/shares/${encodePath(shareId)}`, {
      method: "delete",
      ...options,
    });
  }

  /**
   * List Agent share records received by an Organization.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async organizationAgentShares(
    organizationId: string,
    options?: RequestOptions,
  ): Promise<AgentShare[]> {
    const data = await this.http.data<{ shares: AgentShare[] }>(
      `organizations/${encodePath(organizationId)}/agent-shares`,
      options,
    );
    return data.shares;
  }

  /**
   * List the Organization Agent workspace view, or all shares when no ID is supplied.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  sharedAgents(organizationId?: string, options?: RequestOptions): Promise<SharedAgent[]> {
    const path = organizationId
      ? `organizations/${encodePath(organizationId)}/shared-agents`
      : "shared-agents";
    return this.http.data(path, options);
  }
}
