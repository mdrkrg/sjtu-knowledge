import { encodePath, type HttpClient, type RequestOptions, searchParams } from "./http.js";

/** Tenant RBAC role represented with the product term Workspace. */
export type WorkspaceRole = "owner" | "admin" | "contributor" | "viewer";

export type WorkspaceMemberStatus = "active" | "invited" | "suspended";

export interface RetrieverEngineInfo {
  retriever_type: string;
  retriever_engine_type: string;
}

/** Backend Tenant response represented in the SDK as a Workspace. */
export interface WorkspaceInfo {
  id: number;
  name: string;
  description: string;
  status: string;
  business: string;
  storage_quota: number;
  storage_used: number;
  retriever_engines?: { engines: RetrieverEngineInfo[] };
  created_at: string;
  updated_at: string;
  deleted_at?: unknown;
  [key: string]: unknown;
}

export interface CreatedWorkspace extends WorkspaceInfo {
  /** Present once only when legacy automatic API-key creation is enabled. */
  api_key?: string;
}

export interface CreateWorkspaceInput {
  name: string;
  description?: string;
}

export interface UpdateWorkspaceInput {
  name?: string;
  description?: string;
}

export interface WorkspaceMember {
  user_id: string;
  email: string;
  username: string;
  avatar?: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
  invited_by?: string | null;
  joined_at: string;
}

export interface ListWorkspaceMembersParams {
  page?: number;
  page_size?: number;
  q?: string;
}

export interface WorkspaceMemberPage {
  members: WorkspaceMember[];
  total: number;
  page: number;
  page_size: number;
}

export interface AddWorkspaceMemberInput {
  email: string;
  role: WorkspaceRole;
}

export type WorkspaceInvitationStatus = "pending" | "accepted" | "declined" | "revoked" | "expired";

export interface WorkspaceInvitation {
  id: number;
  tenant_id: number;
  tenant_name?: string;
  invitee_user_id: string;
  invitee_email?: string;
  invitee_name?: string;
  invited_by?: string | null;
  inviter_email?: string;
  inviter_name?: string;
  role: WorkspaceRole;
  status: WorkspaceInvitationStatus;
  message?: string;
  expires_at: string;
  responded_at?: string | null;
  created_at: string;
  invite_url?: string;
  is_share_link?: boolean;
  accepted_count?: number;
}

export interface ListWorkspaceInvitationsParams {
  include_terminal?: boolean;
  page?: number;
  page_size?: number;
}

export interface WorkspaceInvitationPage {
  invitations: WorkspaceInvitation[];
  total: number;
  page?: number;
  page_size?: number;
}

export interface InviteWorkspaceMemberInput {
  email: string;
  role: WorkspaceRole;
  message?: string;
}

export interface CreateWorkspaceInviteLinkInput {
  role: WorkspaceRole;
  message?: string;
}

export interface AcceptedWorkspaceMembership {
  tenant_id: number;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
  joined_at: string;
}

/** Raised when a Tenant-scoped operation has no immutable Workspace selection. */
export class WorkspaceNotSelectedError extends Error {
  constructor(message = "Select a Workspace with client.withWorkspace(id) first") {
    super(message);
    this.name = "WorkspaceNotSelectedError";
  }
}

function requirePositiveId(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive safe integer`);
  }
}

function requireUserId(userId: string): string {
  const value = userId.trim();
  if (!value) throw new Error("userId is required");
  return value;
}

/** Workspace lifecycle, member RBAC, and invitation APIs backed by Tenant routes. */
export class WorkspacesApi {
  constructor(
    private readonly http: HttpClient,
    private readonly workspaceId?: number,
  ) {}

  async list(options?: RequestOptions): Promise<WorkspaceInfo[]> {
    const data = await this.http.data<{ items: WorkspaceInfo[] }>("tenants", options);
    return data.items;
  }

  create(input: CreateWorkspaceInput, options?: RequestOptions): Promise<CreatedWorkspace> {
    return this.http.data("tenants", { method: "post", json: input, ...options });
  }

  async get(options?: RequestOptions): Promise<WorkspaceInfo> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.data(`tenants/${encodePath(workspaceId)}`, options);
  }

  async update(input: UpdateWorkspaceInput, options?: RequestOptions): Promise<WorkspaceInfo> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.data(`tenants/${encodePath(workspaceId)}`, {
      method: "put",
      json: input,
      ...options,
    });
  }

  async delete(options?: RequestOptions): Promise<void> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.void(`tenants/${encodePath(workspaceId)}`, {
      method: "delete",
      ...options,
    });
  }

  async listMembers(
    params: ListWorkspaceMembersParams = {},
    options?: RequestOptions,
  ): Promise<WorkspaceMemberPage> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.data(`tenants/${encodePath(workspaceId)}/members`, {
      searchParams: searchParams({
        q: params.q?.trim(),
        page: params.page,
        page_size: params.page_size,
      }),
      ...options,
    });
  }

  async addMemberDirectly(
    input: AddWorkspaceMemberInput,
    options?: RequestOptions,
  ): Promise<WorkspaceMember> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.data(`tenants/${encodePath(workspaceId)}/members`, {
      method: "post",
      json: input,
      ...options,
    });
  }

  async updateMemberRole(
    userId: string,
    role: WorkspaceRole,
    options?: RequestOptions,
  ): Promise<void> {
    const workspaceId = this.requireWorkspaceId();
    const memberId = requireUserId(userId);
    return this.http.void(`tenants/${encodePath(workspaceId)}/members/${encodePath(memberId)}`, {
      method: "put",
      json: { role },
      ...options,
    });
  }

  async removeMember(userId: string, options?: RequestOptions): Promise<void> {
    const workspaceId = this.requireWorkspaceId();
    const memberId = requireUserId(userId);
    return this.http.void(`tenants/${encodePath(workspaceId)}/members/${encodePath(memberId)}`, {
      method: "delete",
      ...options,
    });
  }

  async leave(options?: RequestOptions): Promise<void> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.void(`tenants/${encodePath(workspaceId)}/leave`, {
      method: "post",
      ...options,
    });
  }

  async listInvitations(
    params: ListWorkspaceInvitationsParams = {},
    options?: RequestOptions,
  ): Promise<WorkspaceInvitationPage> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.data(`tenants/${encodePath(workspaceId)}/invitations`, {
      searchParams: searchParams({
        include_terminal: params.include_terminal ? true : undefined,
        page: params.page,
        page_size: params.page_size,
      }),
      ...options,
    });
  }

  async inviteMember(
    input: InviteWorkspaceMemberInput,
    options?: RequestOptions,
  ): Promise<WorkspaceInvitation> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.data(`tenants/${encodePath(workspaceId)}/invitations`, {
      method: "post",
      json: input,
      ...options,
    });
  }

  async revokeInvitation(invitationId: number, options?: RequestOptions): Promise<void> {
    const workspaceId = this.requireWorkspaceId();
    requirePositiveId(invitationId, "invitationId");
    return this.http.void(
      `tenants/${encodePath(workspaceId)}/invitations/${encodePath(invitationId)}`,
      { method: "delete", ...options },
    );
  }

  async createInviteLink(
    input: CreateWorkspaceInviteLinkInput,
    options?: RequestOptions,
  ): Promise<WorkspaceInvitation> {
    const workspaceId = this.requireWorkspaceId();
    return this.http.data(`tenants/${encodePath(workspaceId)}/invite-links`, {
      method: "post",
      json: input,
      ...options,
    });
  }

  listMyInvitations(
    params: Pick<ListWorkspaceInvitationsParams, "include_terminal"> = {},
    options?: RequestOptions,
  ): Promise<WorkspaceInvitationPage> {
    return this.http.data("me/invitations", {
      searchParams: searchParams({
        include_terminal: params.include_terminal ? true : undefined,
      }),
      ...options,
    });
  }

  async countMyPendingInvitations(options?: RequestOptions): Promise<number> {
    const data = await this.http.data<{ pending_count: number }>(
      "me/invitations/pending-count",
      options,
    );
    return data.pending_count;
  }

  async acceptInvitation(
    invitationId: number,
    options?: RequestOptions,
  ): Promise<AcceptedWorkspaceMembership> {
    requirePositiveId(invitationId, "invitationId");
    const data = await this.http.data<{ membership: AcceptedWorkspaceMembership }>(
      `me/invitations/${encodePath(invitationId)}/accept`,
      { method: "post", ...options },
    );
    return data.membership;
  }

  async declineInvitation(invitationId: number, options?: RequestOptions): Promise<void> {
    requirePositiveId(invitationId, "invitationId");
    return this.http.void(`me/invitations/${encodePath(invitationId)}/decline`, {
      method: "post",
      ...options,
    });
  }

  private requireWorkspaceId(): number {
    if (this.workspaceId === undefined) throw new WorkspaceNotSelectedError();
    return this.workspaceId;
  }
}
