import { encodePath, type HttpClient, type RequestOptions, searchParams } from "./http.js";
import type { KnowledgeBase } from "./knowledge-bases.js";

/** Organization member RBAC role. */
export type SharedSpaceRole = "owner" | "admin" | "editor" | "viewer";
/** Permission assigned to a knowledge-base or Agent share. */
export type SharePermission = "viewer" | "editor";

/** Product Shared Space backed by a WeKnora Organization. */
export interface SharedSpace {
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
  my_role?: SharedSpaceRole;
  has_pending_upgrade?: boolean;
  created_at: string;
  updated_at: string;
}

/** Shared Space creation settings. */
export interface CreateSharedSpaceInput {
  name: string;
  description?: string;
  avatar?: string;
  invite_code_validity_days?: number;
  member_limit?: number;
}

/** Mutable Shared Space settings. */
export type UpdateSharedSpaceInput = Partial<CreateSharedSpaceInput> & {
  require_approval?: boolean;
  searchable?: boolean;
};

/** Shared Space membership and assigned role. */
export interface SharedSpaceMember {
  id: string;
  user_id: string;
  username: string;
  email: string;
  avatar: string;
  role: SharedSpaceRole;
  tenant_id: number;
  joined_at: string;
}

/** User returned by Organization invitation search. */
export interface SharedSpaceUserSummary {
  id: string;
  username: string;
  email: string;
  avatar: string;
}

/** Knowledge-base to Organization sharing relation. */
export interface SharedSpaceKnowledgeBaseShare {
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
  my_role_in_org?: SharedSpaceRole;
  my_permission?: SharePermission;
  created_at: string;
}

/** Agent to Organization sharing relation and optional capability summary. */
export interface SharedSpaceAgentShare {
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
  my_role_in_org?: SharedSpaceRole;
  my_permission?: SharePermission;
  created_at: string;
  scope_kb?: string;
  scope_kb_count?: number;
  scope_web_search?: boolean;
  scope_mcp?: string;
}

/** Knowledge-base item in a Shared Space view. */
export interface SharedSpaceKnowledgeBase {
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

/** Agent item in a Shared Space view. */
export interface SharedSpaceAgent {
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

/** Raised when a selected Shared Space view has no selection. */
export class SharedSpaceNotSelectedError extends Error {
  constructor() {
    super("No shared space is selected; call client.withSharedSpace(sharedSpaceId) first");
    this.name = "SharedSpaceNotSelectedError";
  }
}

/**
 * Shared Space CRUD, member RBAC, and knowledge-base/Agent sharing APIs backed
 * by Organization routes. The wire protocol retains its organization fields.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
 */
export class SharedSpacesApi {
  readonly selectedId?: string;

  constructor(
    private readonly http: HttpClient,
    selectedId?: string,
  ) {
    this.selectedId = selectedId;
  }

  /**
   * Create a Shared Space.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  create(input: CreateSharedSpaceInput, options?: RequestOptions): Promise<SharedSpace> {
    return this.http.data("organizations", { method: "post", json: input, ...options });
  }

  /**
   * List Shared Spaces joined by the current user.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async list(options?: RequestOptions): Promise<SharedSpace[]> {
    const data = await this.http.data<{ organizations: SharedSpace[] }>("organizations", options);
    return data.organizations;
  }

  /**
   * Get Shared Space details and the current user's role.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  get(id: string, options?: RequestOptions): Promise<SharedSpace> {
    return this.http.data(`organizations/${encodePath(id)}`, options);
  }

  /**
   * Update Shared Space settings.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  update(
    id: string,
    input: UpdateSharedSpaceInput,
    options?: RequestOptions,
  ): Promise<SharedSpace> {
    return this.http.data(`organizations/${encodePath(id)}`, {
      method: "put",
      json: input,
      ...options,
    });
  }

  /**
   * Delete a Shared Space and its membership/share records.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  delete(id: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`organizations/${encodePath(id)}`, { method: "delete", ...options });
  }

  /**
   * List Shared Space members and roles.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async members(id: string, options?: RequestOptions): Promise<SharedSpaceMember[]> {
    const data = await this.http.data<{ members: SharedSpaceMember[] }>(
      `organizations/${encodePath(id)}/members`,
      options,
    );
    return data.members;
  }

  /**
   * Search users who can be invited to a Shared Space.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  searchUsers(
    id: string,
    query: string,
    limit = 10,
    options?: RequestOptions,
  ): Promise<SharedSpaceUserSummary[]> {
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
    role: Exclude<SharedSpaceRole, "owner">,
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void(`organizations/${encodePath(id)}/invite`, {
      method: "post",
      json: { user_id: userId, role },
      ...options,
    });
  }

  /**
   * Change a Shared Space member role.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  updateMemberRole(
    id: string,
    userId: string,
    role: Exclude<SharedSpaceRole, "owner">,
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void(`organizations/${encodePath(id)}/members/${encodePath(userId)}`, {
      method: "put",
      json: { role },
      ...options,
    });
  }

  /**
   * Remove a non-owner member from a Shared Space.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  removeMember(id: string, userId: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`organizations/${encodePath(id)}/members/${encodePath(userId)}`, {
      method: "delete",
      ...options,
    });
  }

  /**
   * Share a Workspace-owned knowledge base to a Shared Space.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  shareKnowledgeBase(
    knowledgeBaseId: string,
    sharedSpaceId: string,
    permission: SharePermission,
    options?: RequestOptions,
  ): Promise<SharedSpaceKnowledgeBaseShare> {
    return this.http.data(`knowledge-bases/${encodePath(knowledgeBaseId)}/shares`, {
      method: "post",
      json: { organization_id: sharedSpaceId, permission },
      ...options,
    });
  }

  /**
   * List Shared Space shares created for a knowledge base.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async knowledgeBaseShares(
    knowledgeBaseId: string,
    options?: RequestOptions,
  ): Promise<SharedSpaceKnowledgeBaseShare[]> {
    const data = await this.http.data<{ shares: SharedSpaceKnowledgeBaseShare[] }>(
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
   * List knowledge-base share records received by a Shared Space.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async sharedSpaceKnowledgeBaseShares(
    sharedSpaceId: string,
    options?: RequestOptions,
  ): Promise<SharedSpaceKnowledgeBaseShare[]> {
    const data = await this.http.data<{ shares: SharedSpaceKnowledgeBaseShare[] }>(
      `organizations/${encodePath(sharedSpaceId)}/shares`,
      options,
    );
    return data.shares;
  }

  /** List a Shared Space knowledge-base view, or all shares when no ID is supplied. */
  sharedKnowledgeBases(
    sharedSpaceId?: string,
    options?: RequestOptions,
  ): Promise<SharedSpaceKnowledgeBase[]> {
    const path = sharedSpaceId
      ? `organizations/${encodePath(sharedSpaceId)}/shared-knowledge-bases`
      : "shared-knowledge-bases";
    return this.http.data(path, options);
  }

  /**
   * Share a Workspace-owned Agent to a Shared Space.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  shareAgent(
    agentId: string,
    sharedSpaceId: string,
    permission: SharePermission,
    options?: RequestOptions,
  ): Promise<SharedSpaceAgentShare> {
    return this.http.data(`agents/${encodePath(agentId)}/shares`, {
      method: "post",
      json: { organization_id: sharedSpaceId, permission },
      ...options,
    });
  }

  /**
   * List Shared Space shares created for an Agent.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async agentShares(agentId: string, options?: RequestOptions): Promise<SharedSpaceAgentShare[]> {
    const data = await this.http.data<{ shares: SharedSpaceAgentShare[] }>(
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
   * List Agent share records received by a Shared Space.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  async sharedSpaceAgentShares(
    sharedSpaceId: string,
    options?: RequestOptions,
  ): Promise<SharedSpaceAgentShare[]> {
    const data = await this.http.data<{ shares: SharedSpaceAgentShare[] }>(
      `organizations/${encodePath(sharedSpaceId)}/agent-shares`,
      options,
    );
    return data.shares;
  }

  /** List a Shared Space Agent view, or all shares when no ID is supplied. */
  sharedAgents(sharedSpaceId?: string, options?: RequestOptions): Promise<SharedSpaceAgent[]> {
    const path = sharedSpaceId
      ? `organizations/${encodePath(sharedSpaceId)}/shared-agents`
      : "shared-agents";
    return this.http.data(path, options);
  }

  /** Return the selected Shared Space. */
  selected(options?: RequestOptions): Promise<SharedSpace> {
    return this.get(this.requireSelectedId(), options);
  }

  /** List knowledge bases visible in the selected Shared Space. */
  knowledgeBases(options?: RequestOptions): Promise<SharedSpaceKnowledgeBase[]> {
    return this.sharedKnowledgeBases(this.requireSelectedId(), options);
  }

  /** Add a knowledge base to the selected Shared Space. */
  addKnowledgeBase(
    knowledgeBaseId: string,
    permission: SharePermission,
    options?: RequestOptions,
  ): Promise<SharedSpaceKnowledgeBaseShare> {
    return this.shareKnowledgeBase(knowledgeBaseId, this.requireSelectedId(), permission, options);
  }

  /** Update a knowledge-base share in the selected Shared Space. */
  updateKnowledgeBasePermission(
    knowledgeBaseId: string,
    shareId: string,
    permission: SharePermission,
    options?: RequestOptions,
  ): Promise<void> {
    this.requireSelectedId();
    return this.updateKnowledgeBaseShare(knowledgeBaseId, shareId, permission, options);
  }

  /** Remove a knowledge-base share from the selected Shared Space. */
  removeKnowledgeBase(
    knowledgeBaseId: string,
    shareId: string,
    options?: RequestOptions,
  ): Promise<void> {
    this.requireSelectedId();
    return this.removeKnowledgeBaseShare(knowledgeBaseId, shareId, options);
  }

  /** List Agents visible in the selected Shared Space. */
  agents(options?: RequestOptions): Promise<SharedSpaceAgent[]> {
    return this.sharedAgents(this.requireSelectedId(), options);
  }

  /** Add an Agent to the selected Shared Space. */
  addAgent(
    agentId: string,
    permission: SharePermission,
    options?: RequestOptions,
  ): Promise<SharedSpaceAgentShare> {
    return this.shareAgent(agentId, this.requireSelectedId(), permission, options);
  }

  /** Remove an Agent share from the selected Shared Space. */
  removeAgent(agentId: string, shareId: string, options?: RequestOptions): Promise<void> {
    this.requireSelectedId();
    return this.removeAgentShare(agentId, shareId, options);
  }

  private requireSelectedId(): string {
    if (!this.selectedId) throw new SharedSpaceNotSelectedError();
    return this.selectedId;
  }
}
