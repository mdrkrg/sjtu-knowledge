import type { HttpClient, RequestOptions } from "./http.js";
import {
  type AgentShare,
  type CreateOrganizationInput,
  type KnowledgeBaseShare,
  type Organization,
  type OrganizationMember,
  type OrganizationRole,
  OrganizationsApi,
  type SharedAgent,
  type SharedKnowledgeBase,
  type SharePermission,
  type UpdateOrganizationInput,
  type UserSummary,
} from "./organizations.js";

/** Organization aliases exposed using product workspace terminology. */
export type Workspace = Organization;
export type WorkspaceMember = OrganizationMember;
export type WorkspaceRole = OrganizationRole;
export type WorkspaceSharePermission = SharePermission;
export type CreateWorkspaceInput = CreateOrganizationInput;
export type UpdateWorkspaceInput = UpdateOrganizationInput;
export type WorkspaceKnowledgeBase = SharedKnowledgeBase;
export type WorkspaceKnowledgeBaseShare = KnowledgeBaseShare;
export type WorkspaceAgent = SharedAgent;
export type WorkspaceAgentShare = AgentShare;
export type WorkspaceUserSummary = UserSummary;

/** Raised when a selected-workspace view is used before `withWorkspace`. */
export class WorkspaceNotSelectedError extends Error {
  constructor() {
    super("No workspace is selected; call client.withWorkspace(organizationId) first");
    this.name = "WorkspaceNotSelectedError";
  }
}

/**
 * Product-level workspace API backed by WeKnora Organization endpoints.
 * See the SDK README section "Workspace 管理" for selection and resource-sharing examples.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
 */
export class WorkspacesApi extends OrganizationsApi {
  readonly selectedId?: string;

  constructor(http: HttpClient, selectedId?: string) {
    super(http);
    this.selectedId = selectedId;
  }

  /**
   * Return the selected Organization workspace.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  selected(options?: RequestOptions): Promise<Workspace> {
    return this.get(this.requireSelectedId(), options);
  }

  /**
   * List knowledge bases visible in the selected workspace.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  knowledgeBases(options?: RequestOptions): Promise<WorkspaceKnowledgeBase[]> {
    return this.sharedKnowledgeBases(this.requireSelectedId(), options);
  }

  /**
   * Add a knowledge base to the selected workspace through a share relation.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  addKnowledgeBase(
    knowledgeBaseId: string,
    permission: WorkspaceSharePermission,
    options?: RequestOptions,
  ): Promise<WorkspaceKnowledgeBaseShare> {
    return this.shareKnowledgeBase(knowledgeBaseId, this.requireSelectedId(), permission, options);
  }

  /**
   * Update a selected workspace knowledge-base share permission.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  updateKnowledgeBasePermission(
    knowledgeBaseId: string,
    shareId: string,
    permission: WorkspaceSharePermission,
    options?: RequestOptions,
  ): Promise<void> {
    this.requireSelectedId();
    return this.updateKnowledgeBaseShare(knowledgeBaseId, shareId, permission, options);
  }

  /**
   * Remove a knowledge-base share from the selected workspace.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  removeKnowledgeBase(
    knowledgeBaseId: string,
    shareId: string,
    options?: RequestOptions,
  ): Promise<void> {
    this.requireSelectedId();
    return this.removeKnowledgeBaseShare(knowledgeBaseId, shareId, options);
  }

  /**
   * List Agents visible in the selected workspace.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  agents(options?: RequestOptions): Promise<WorkspaceAgent[]> {
    return this.sharedAgents(this.requireSelectedId(), options);
  }

  /**
   * Add an Agent to the selected workspace through a share relation.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  addAgent(agentId: string, permission: WorkspaceSharePermission, options?: RequestOptions) {
    return this.shareAgent(agentId, this.requireSelectedId(), permission, options);
  }

  /**
   * Remove an Agent share from the selected workspace.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  removeAgent(agentId: string, shareId: string, options?: RequestOptions): Promise<void> {
    this.requireSelectedId();
    return this.removeAgentShare(agentId, shareId, options);
  }

  private requireSelectedId(): string {
    if (!this.selectedId) throw new WorkspaceNotSelectedError();
    return this.selectedId;
  }
}
