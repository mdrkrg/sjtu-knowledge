import type { Chunk, SearchResult } from "@sjtu-knowledge/weknora-sdk";
import type { DocumentResponse } from "@/shared/contracts";
import { type DocumentArtifact, getDocumentArtifact } from "../documents/catalog";
import { createWeKnoraService, type WeKnoraService } from "../weknora/client";

export interface RetrievedChunk {
  documentId: string;
  sectionId: string;
  text: string;
  start: number;
  end: number;
  score: number;
}

function locateEvidence(
  document: DocumentResponse,
  markdown: string,
  chunk: Chunk,
  result: SearchResult,
): RetrievedChunk | undefined {
  if (
    chunk.start_at < 0 ||
    chunk.end_at <= chunk.start_at ||
    markdown.slice(chunk.start_at, chunk.end_at) !== chunk.content
  )
    return undefined;
  const headings = [...markdown.matchAll(/^(#{1,6})\s+.+?\s*$/gm)];
  const starts = headings.length
    ? [...(headings[0]?.index ? [0] : []), ...headings.map((heading) => heading.index ?? 0)]
    : [0];
  for (const [index, start] of starts.entries()) {
    const end = starts[index + 1] ?? markdown.length;
    if (chunk.start_at >= start && chunk.end_at <= end) {
      const section = document.sections[index];
      if (!section) return undefined;
      return {
        documentId: document.id,
        sectionId: section.id,
        text: chunk.content,
        start: chunk.start_at - start,
        end: chunk.end_at - start,
        score: result.score,
      };
    }
  }
  return undefined;
}
export async function resolveRetrievedChunks(
  results: readonly SearchResult[],
  allowedKnowledgeIds: ReadonlySet<string>,
  service: WeKnoraService,
  signal?: AbortSignal,
): Promise<Array<RetrievedChunk | undefined>> {
  const documents = new Map<string, Promise<DocumentArtifact>>();
  const loadDocument = (knowledgeId: string) => {
    let document = documents.get(knowledgeId);
    if (!document) {
      document = getDocumentArtifact(knowledgeId, service, signal);
      documents.set(knowledgeId, document);
    }
    return document;
  };
  return Promise.all(
    results.map(async (result) => {
      if (!allowedKnowledgeIds.has(result.knowledge_id)) return undefined;
      try {
        const [source, chunk] = await Promise.all([
          loadDocument(result.knowledge_id),
          signal
            ? service.client.knowledge.getChunk(result.id, { signal })
            : service.client.knowledge.getChunk(result.id),
        ]);
        return locateEvidence(source.document, source.markdown, chunk, result);
      } catch {
        // A single unavailable or non-citable result must not discard later evidence.
        return undefined;
      }
    }),
  );
}

export async function retrieve(
  query: string,
  limit = 6,
  service: WeKnoraService = createWeKnoraService(),
  signal?: AbortSignal,
): Promise<RetrievedChunk[]> {
  const files = (await service.listKnowledgeFiles()).filter(
    (file) => file.parseStatus === "completed" && file.enableStatus === "enabled",
  );
  const knowledgeIds = files.map((file) => file.id);
  if (!knowledgeIds.length) return [];
  const allowedIds = new Set(knowledgeIds);
  const results = await (signal
    ? service.client.search.knowledge({ query, knowledge_ids: knowledgeIds }, { signal })
    : service.client.search.knowledge({ query, knowledge_ids: knowledgeIds }));
  const chunks = await resolveRetrievedChunks(results, allowedIds, service, signal);
  return chunks.filter((chunk): chunk is RetrievedChunk => chunk !== undefined).slice(0, limit);
}
