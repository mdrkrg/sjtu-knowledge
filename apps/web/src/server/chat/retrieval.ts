import {
  type Chunk,
  type KnowledgeRetrieveData,
  type KnowledgeRetrieveHistoryMessage,
  type KnowledgeRetrieveIntent,
  type KnowledgeRetrieveResult,
  WeKnoraApiError,
} from "@sjtu-knowledge/weknora-sdk";
import { type DocumentArtifact, getDocumentArtifact } from "../documents/catalog";
import type { WeKnoraService } from "../weknora/client";

export interface CitableChunk {
  chunkId: string;
  documentId: string;
  sectionId: string;
  text: string;
  start: number;
  end: number;
  score: number;
}

export interface EvidenceSentence extends CitableChunk {
  id: number;
}

export interface RetrievalContext {
  rewriteQuery: string;
  intent: KnowledgeRetrieveIntent | "no_scope";
  sentences: EvidenceSentence[];
}

function locateEvidence(
  artifact: DocumentArtifact,
  chunk: Chunk,
  result: KnowledgeRetrieveResult,
): CitableChunk | undefined {
  const markdown = artifact.markdown;
  if (
    chunk.start_at < 0 ||
    chunk.end_at <= chunk.start_at ||
    markdown.slice(chunk.start_at, chunk.end_at) !== chunk.content
  )
    return undefined;
  const mapping = artifact.sectionMappings.find(
    (candidate) => chunk.start_at >= candidate.sourceStart && chunk.end_at <= candidate.sourceEnd,
  );
  if (!mapping) return undefined;
  const range = mapping.mapSourceRange(chunk.start_at, chunk.end_at);
  const section = artifact.document.sections.find(
    (candidate) => candidate.id === mapping.sectionId,
  );
  if (!range || !section || section.markdown.slice(range.start, range.end) !== chunk.content)
    return undefined;
  return {
    chunkId: result.id,
    documentId: artifact.document.id,
    sectionId: mapping.sectionId,
    text: chunk.content,
    start: range.start,
    end: range.end,
    score: result.score,
  };
}

export async function resolveRetrievedChunks(
  results: readonly KnowledgeRetrieveResult[],
  allowedKnowledgeIds: ReadonlySet<string>,
  service: WeKnoraService,
  signal?: AbortSignal,
): Promise<Array<CitableChunk | undefined>> {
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
        const [artifact, chunk] = await Promise.all([
          loadDocument(result.knowledge_id),
          signal
            ? service.client.knowledge.getChunk(result.id, { signal })
            : service.client.knowledge.getChunk(result.id),
        ]);
        return locateEvidence(artifact, chunk, result);
      } catch {
        return undefined;
      }
    }),
  );
}

const sentenceTerminalPattern = /[.!?。！？]["'”’）)\]】》」』]*\s*$/u;
const hasLineBoundary = (value: string) => /\S[^\r\n]*[\r\n]+[^\r\n]*\S/u.test(value);
const isWholeUnsplittableChunk = (chunk: CitableChunk, start: number, end: number, text: string) =>
  start === chunk.start &&
  end === chunk.end &&
  !sentenceTerminalPattern.test(text) &&
  !hasLineBoundary(chunk.text);

export function splitEvidenceSentences(
  chunks: readonly CitableChunk[],
  limit = 60,
): EvidenceSentence[] {
  const segmenter = new Intl.Segmenter(["zh-CN", "en"], { granularity: "sentence" });
  const sentences: EvidenceSentence[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const segments = [...segmenter.segment(chunk.text)];
    for (let index = 0; index < segments.length; index += 1) {
      const first = segments[index];
      if (!first) continue;
      let segment = first.segment;
      const segmentStart = first.index;
      while (/\b(?:Mr|Mrs|Ms|Dr|Prof)\.\s*$/u.test(segment) && segments[index + 1]) {
        index += 1;
        segment += segments[index]?.segment;
      }
      for (const line of segment.matchAll(/[^\r\n]+/g)) {
        const raw = line[0];
        const leading = raw.length - raw.trimStart().length;
        const text = raw.trim();
        if (!text) continue;
        const start = chunk.start + segmentStart + (line.index ?? 0) + leading;
        const end = start + text.length;
        if (isWholeUnsplittableChunk(chunk, start, end, text)) continue;
        const key = `${chunk.documentId}\u0000${chunk.sectionId}\u0000${start}\u0000${end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        sentences.push({ ...chunk, text, start, end, id: sentences.length + 1 });
        if (sentences.length === limit) return sentences;
      }
    }
  }
  return sentences;
}

const queryUnderstandingUnavailable = (error: unknown): boolean =>
  error instanceof WeKnoraApiError && /exactly one default KnowledgeQA model/i.test(error.message);

export async function retrieve(
  query: string,
  service: WeKnoraService,
  history: KnowledgeRetrieveHistoryMessage[],
  signal?: AbortSignal,
): Promise<RetrievalContext> {
  const files = (await service.listKnowledgeFiles()).filter(
    (file) => file.parseStatus === "completed" && file.enableStatus === "enabled",
  );
  const knowledgeIds = [...new Set(files.map((file) => file.id))];
  const knowledgeBaseIds = [...new Set(files.map((file) => file.knowledgeBaseId))];
  if (!knowledgeIds.length) return { rewriteQuery: query, intent: "no_scope", sentences: [] };
  const input = {
    query,
    knowledge_base_ids: knowledgeBaseIds,
    knowledge_ids: knowledgeIds,
    history,
    enable_query_understand: true,
    enable_query_expansion: true,
  };
  let response: KnowledgeRetrieveData;
  try {
    response = await (signal
      ? service.client.search.retrieve(input, { signal })
      : service.client.search.retrieve(input));
  } catch (error) {
    if (!queryUnderstandingUnavailable(error)) throw error;
    response = await (signal
      ? service.client.search.retrieve({ ...input, enable_query_understand: false }, { signal })
      : service.client.search.retrieve({ ...input, enable_query_understand: false }));
  }
  const citableIntents = new Set<KnowledgeRetrieveIntent>([
    "kb_search",
    "clarification",
    "summarize",
    "follow_up",
    "doc_only",
  ]);
  if (!citableIntents.has(response.intent))
    return { rewriteQuery: response.rewrite_query, intent: response.intent, sentences: [] };
  const chunks = await resolveRetrievedChunks(
    response.results,
    new Set(knowledgeIds),
    service,
    signal,
  );
  return {
    rewriteQuery: response.rewrite_query,
    intent: response.intent,
    sentences: splitEvidenceSentences(
      chunks.filter((chunk): chunk is CitableChunk => chunk !== undefined),
    ),
  };
}
