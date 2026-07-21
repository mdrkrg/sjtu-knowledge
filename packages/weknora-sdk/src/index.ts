import { AuthApi } from "./auth.js";
import { ChatApi } from "./chat.js";
import { HttpClient, type WeKnoraAuth, type WeKnoraClientConfig } from "./http.js";
import { KnowledgeApi } from "./knowledge.js";
import { KnowledgeBasesApi } from "./knowledge-bases.js";
import { SearchApi } from "./search.js";
import { SharedSpacesApi } from "./shared-spaces.js";

export * from "./auth.js";
export * from "./chat.js";
export * from "./http.js";
export * from "./knowledge.js";
export * from "./knowledge-bases.js";
export * from "./search.js";
export * from "./shared-spaces.js";
export * from "./types.js";

/**
 * WeKnora SDK entry point, grouped by product capability.
 *
 * @see https://github.com/Tencent/WeKnora/tree/main/docs/api
 */
export class WeKnoraClient {
  readonly auth: AuthApi;
  readonly sharedSpaces: SharedSpacesApi;
  readonly search: SearchApi;
  readonly knowledgeBases: KnowledgeBasesApi;
  readonly knowledge: KnowledgeApi;
  readonly chat: ChatApi;

  private readonly config: WeKnoraClientConfig;

  constructor(config: WeKnoraClientConfig) {
    this.config = config;
    const http = new HttpClient(config);
    this.auth = new AuthApi(http);
    this.sharedSpaces = new SharedSpacesApi(http, config.sharedSpaceId);
    this.search = new SearchApi(http);
    this.knowledgeBases = new KnowledgeBasesApi(http);
    this.knowledge = new KnowledgeApi(http);
    this.chat = new ChatApi(http);
  }

  /**
   * Return a client using another API credential while preserving Shared Space selection.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/auth.md
   */
  withAuth(auth: WeKnoraAuth): WeKnoraClient {
    return new WeKnoraClient({
      ...this.config,
      apiKey: undefined,
      token: undefined,
      tokenProvider: undefined,
      ...auth,
    });
  }

  withWorkspace(workspaceId: number): WeKnoraClient {
    return new WeKnoraClient({ ...this.config, workspaceId });
  }

  /**
   * Select an Organization-backed Shared Space for its shared resource views.
   * This does not alter authenticated Workspace context or X-Tenant-ID.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md
   */
  withSharedSpace(sharedSpaceId: string): WeKnoraClient {
    return new WeKnoraClient({ ...this.config, sharedSpaceId });
  }
}
