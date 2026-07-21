import { type Knowledge, type WeKnoraApiError, WeKnoraClient } from "@sjtu-knowledge/weknora-sdk";
import type { KnowledgeCatalog, KnowledgeFileSummary } from "@/shared/contracts";

export type { KnowledgeCatalog, KnowledgeFileSummary } from "@/shared/contracts";
export type { WeKnoraApiError };

export interface WeKnoraService {
  client: Pick<WeKnoraClient, "knowledgeBases" | "knowledge" | "search" | "chat">;
  listKnowledgeCatalog(): Promise<KnowledgeCatalog>;
  listKnowledgeFiles(): Promise<KnowledgeFileSummary[]>;
}

function configuredClient(): WeKnoraClient {
  const { WEKNORA_BASE_URL: baseUrl, WEKNORA_API_KEY: apiKey } = process.env;
  if (!baseUrl || !apiKey)
    throw new Error("WEKNORA_BASE_URL and WEKNORA_API_KEY must be configured");
  return new WeKnoraClient({ baseUrl, apiKey });
}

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
  client: Pick<
    WeKnoraClient,
    "knowledgeBases" | "knowledge" | "search" | "chat"
  > = configuredClient(),
): WeKnoraService {
  return {
    client,
    listKnowledgeCatalog: () => loadKnowledgeCatalog(client),
    async listKnowledgeFiles(): Promise<KnowledgeFileSummary[]> {
      return (await loadKnowledgeCatalog(client)).files;
    },
  };
}
