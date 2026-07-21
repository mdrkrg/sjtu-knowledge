import {
  type Knowledge,
  type TokenProvider,
  type WeKnoraApiError,
  type WeKnoraClient,
  WeKnoraSession,
} from "@sjtu-knowledge/weknora-sdk";
import type { KnowledgeCatalog, KnowledgeFileSummary } from "@/shared/contracts";

export type { KnowledgeCatalog, KnowledgeFileSummary } from "@/shared/contracts";
export type { WeKnoraApiError };

export interface WeKnoraService {
  client: Pick<WeKnoraClient, "knowledgeBases" | "knowledge" | "search" | "chat">;
  listKnowledgeCatalog(): Promise<KnowledgeCatalog>;
  listKnowledgeFiles(): Promise<KnowledgeFileSummary[]>;
}

const configurationError =
  "WEKNORA_BASE_URL, WEKNORA_EMAIL, and WEKNORA_PASSWORD must be configured";

class MemoryTokenStore implements TokenProvider {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;

  async getAccessToken(): Promise<string | null> {
    return this.accessToken;
  }

  async getRefreshToken(): Promise<string | null> {
    return this.refreshToken;
  }

  async setTokens(accessToken: string, refreshToken: string): Promise<void> {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
  }

  async clear(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
  }
}

let configuredService: Promise<WeKnoraService> | null = null;

function toSummary(knowledge: Knowledge): KnowledgeFileSummary {
  return {
    id: knowledge.id,
    name: knowledge.title || knowledge.file_name || knowledge.id,
    fileType: knowledge.file_type,
    sizeBytes: knowledge.file_size,
    knowledgeBaseId: knowledge.knowledge_base_id,
    parseStatus: knowledge.parse_status,
    enableStatus: knowledge.enable_status,
    filePath: knowledge.file_path,
  };
}

async function loadKnowledgeCatalog(client: WeKnoraService["client"]): Promise<KnowledgeCatalog> {
  const files: KnowledgeFileSummary[] = [];
  const ids = new Set<string>();
  const knowledgeBases = await client.knowledgeBases.list();

  for (const knowledgeBase of knowledgeBases) {
    let page = 1;
    const pageSize = 100;
    while (true) {
      const result = await client.knowledge.list(knowledgeBase.id, { page, pageSize });
      if (result.pageSize <= 0) throw new Error("Weknora knowledge pagination made no progress");
      if (result.data.length === 0 && page * result.pageSize < result.total) {
        throw new Error("Weknora knowledge pagination made no progress");
      }
      for (const knowledge of result.data) {
        if (knowledge.type === "file" && !ids.has(knowledge.id)) {
          ids.add(knowledge.id);
          files.push(toSummary(knowledge));
        }
      }
      if (page * result.pageSize >= result.total) break;
      page += 1;
    }
  }

  return {
    knowledgeBases: knowledgeBases.map(({ id, name }) => ({ id, name })),
    files,
  };
}

export function createWeKnoraService(
  client: Pick<WeKnoraClient, "knowledgeBases" | "knowledge" | "search" | "chat">,
): WeKnoraService {
  return {
    client,
    listKnowledgeCatalog: () => loadKnowledgeCatalog(client),
    async listKnowledgeFiles(): Promise<KnowledgeFileSummary[]> {
      return (await loadKnowledgeCatalog(client)).files;
    },
  };
}

export async function getConfiguredWeKnoraService(): Promise<WeKnoraService> {
  if (configuredService) return configuredService;

  const {
    WEKNORA_BASE_URL: baseUrl,
    WEKNORA_EMAIL: email,
    WEKNORA_PASSWORD: password,
  } = process.env;
  if (!baseUrl || !email || !password) throw new Error(configurationError);

  configuredService = (async () => {
    const tokenStore = new MemoryTokenStore();
    const session = new WeKnoraSession({ baseUrl, tokenStore });
    await session.login({ email, password });
    return createWeKnoraService(session.client);
  })();
  try {
    return await configuredService;
  } catch (error) {
    configuredService = null;
    throw error;
  }
}
