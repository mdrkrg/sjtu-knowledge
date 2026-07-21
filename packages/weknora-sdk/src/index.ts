import { AuthApi } from "./auth.js";
import { ChatApi } from "./chat.js";
import { HttpClient, type WeKnoraAuth, type WeKnoraClientConfig } from "./http.js";
import { KnowledgeApi } from "./knowledge.js";
import { KnowledgeBasesApi } from "./knowledge-bases.js";
import type { OrganizationsApi } from "./organizations.js";
import { SearchApi } from "./search.js";
import { WorkspacesApi } from "./workspaces.js";

export * from "./auth.js";
export * from "./chat.js";
export * from "./http.js";
export * from "./knowledge.js";
export * from "./knowledge-bases.js";
export * from "./organizations.js";
export * from "./search.js";
export * from "./types.js";
export * from "./workspaces.js";

/**
 * WeKnora SDK entry point, grouped by product capability.
 *
 * @see https://github.com/Tencent/WeKnora/tree/main/docs/api
 */
export class WeKnoraClient {
  readonly auth: AuthApi;
  readonly workspaces: WorkspacesApi;
  readonly search: SearchApi;
  readonly knowledgeBases: KnowledgeBasesApi;
  readonly knowledge: KnowledgeApi;
  readonly organizations: OrganizationsApi;
  readonly chat: ChatApi;

  private readonly config: WeKnoraClientConfig;

  constructor(config: WeKnoraClientConfig) {
    this.config = config;
    const http = new HttpClient(config);
    this.auth = new AuthApi(http);
    this.workspaces = new WorkspacesApi(http, config.organizationId);
    this.search = new SearchApi(http);
    this.knowledgeBases = new KnowledgeBasesApi(http);
    this.knowledge = new KnowledgeApi(http);
    this.organizations = this.workspaces;
    this.chat = new ChatApi(http);
  }

  /**
   * Return a client using another API credential. This changes Tenant auth, not product workspace.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/auth.md
   */
  withAuth(auth: WeKnoraAuth): WeKnoraClient {
    return new WeKnoraClient({
      ...this.config,
      apiKey: undefined,
      token: undefined,
      tokenProvider: undefined,
      tenantProvider: undefined,
      ...auth,
    });
  }

  /**
   * Select an Organization workspace for its shared knowledge-base and Agent views.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  withWorkspace(organizationId: string): WeKnoraClient {
    return new WeKnoraClient({ ...this.config, organizationId });
  }
}
