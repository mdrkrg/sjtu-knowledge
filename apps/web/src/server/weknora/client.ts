import {
  type Knowledge,
  type ParseStatus,
  type WeKnoraApiError,
  WeKnoraClient,
} from "@sjtu-knowledge/weknora-sdk";

export type { WeKnoraApiError };

export interface KnowledgeFileSummary {
  id: string;
  name: string;
  fileType: string;
  sizeBytes: number;
  knowledgeBaseId: string;
  parseStatus: ParseStatus;
  enableStatus: string;
  filePath: string;
}

export interface WeKnoraService {
  client: Pick<WeKnoraClient, "knowledgeBases" | "knowledge" | "search">;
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

export function createWeKnoraService(
  client: Pick<WeKnoraClient, "knowledgeBases" | "knowledge" | "search"> = configuredClient(),
): WeKnoraService {
  return {
    client,
    async listKnowledgeFiles(): Promise<KnowledgeFileSummary[]> {
      const files: KnowledgeFileSummary[] = [];
      const ids = new Set<string>();
      const knowledgeBases = await client.knowledgeBases.list();

      for (const knowledgeBase of knowledgeBases) {
        let page = 1;
        const pageSize = 100;
        while (true) {
          const result = await client.knowledge.list(knowledgeBase.id, { page, pageSize });
          if (result.pageSize <= 0)
            throw new Error("Weknora knowledge pagination made no progress");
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
      return files;
    },
  };
}
