import type { SearchResult } from "@sjtu-knowledge/weknora-sdk";
import type { DocumentResponse } from "@/shared/contracts";
import { getDocument } from "../documents/catalog";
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
  evidence: string,
  result: SearchResult,
): RetrievedChunk | undefined {
  const artifact = document.sections.map((section) => section.markdown).join("");
  const exactSpan =
    result.start_at >= 0 &&
    result.end_at > result.start_at &&
    artifact.slice(result.start_at, result.end_at) === evidence
      ? { start: result.start_at, end: result.end_at }
      : undefined;
  const matches = document.sections.flatMap((section) => {
    const start = section.markdown.indexOf(evidence);
    return start >= 0 && section.markdown.indexOf(evidence, start + evidence.length) < 0
      ? [{ section, start }]
      : [];
  });
  if (exactSpan) {
    let offset = 0;
    for (const section of document.sections) {
      const sectionEnd = offset + section.markdown.length;
      if (exactSpan.start >= offset && exactSpan.end <= sectionEnd)
        return {
          documentId: document.id,
          sectionId: section.id,
          text: evidence,
          start: exactSpan.start - offset,
          end: exactSpan.end - offset,
          score: result.score,
        };
      offset = sectionEnd;
    }
  }
  if (matches.length !== 1) return undefined;
  return {
    documentId: document.id,
    sectionId: matches[0].section.id,
    text: evidence,
    start: matches[0].start,
    end: matches[0].start + evidence.length,
    score: result.score,
  };
}

export async function retrieve(
  query: string,
  limit = 6,
  service: WeKnoraService = createWeKnoraService(),
): Promise<RetrievedChunk[]> {
  const knowledgeIds = (await service.listKnowledgeFiles()).map((file) => file.id);
  if (!knowledgeIds.length) return [];
  const allowedIds = new Set(knowledgeIds);
  const results = await service.client.search.knowledge({ query, knowledge_ids: knowledgeIds });
  const documents = new Map<string, Promise<DocumentResponse>>();
  const loadDocument = (knowledgeId: string) => {
    let document = documents.get(knowledgeId);
    if (!document) {
      document = getDocument(knowledgeId, service);
      documents.set(knowledgeId, document);
    }
    return document;
  };
  const chunks: RetrievedChunk[] = [];
  for (const result of results) {
    if (!allowedIds.has(result.knowledge_id)) continue;
    const evidence = result.matched_content || result.content;
    if (!evidence) continue;
    try {
      const chunk = locateEvidence(await loadDocument(result.knowledge_id), evidence, result);
      if (chunk) chunks.push(chunk);
    } catch {
      // Unloadable artifacts cannot be cited.
    }
    if (chunks.length === limit) break;
  }
  return chunks;
}
