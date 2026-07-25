import type { Chunk, KnowledgeRetrieveResult } from "@sjtu-knowledge/weknora-sdk";
import {
  type DocumentArtifact,
  getDocumentArtifact,
  isExactMarkdownImage,
} from "../documents/catalog";
import { errorFields, logger } from "../logging";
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

export interface RetrievedChunk {
  chunkId: string;
  text: string;
  score: number;
}

export interface RetrievalContext {
  retrievedChunks: RetrievedChunk[];
  sentences: EvidenceSentence[];
}
interface SentenceSplitDiagnostics {
  candidate_sentence_count: number;
  empty_fragment_count: number;
  duplicate_sentence_count: number;
  unsplittable_chunk_count: number;
  sentence_limit_reached: boolean;
}

const emptySplitDiagnostics = (): SentenceSplitDiagnostics => ({
  candidate_sentence_count: 0,
  empty_fragment_count: 0,
  duplicate_sentence_count: 0,
  unsplittable_chunk_count: 0,
  sentence_limit_reached: false,
});
type CitationResolutionFailure =
  | "outside_workspace_scope"
  | "chunk_load_failed"
  | "document_artifact_load_failed"
  | "invalid_source_range"
  | "source_text_mismatch"
  | "section_mapping_missing"
  | "rendered_range_mapping_failed"
  | "rendered_text_mismatch";
interface RetrievalResolutionDiagnostics {
  citation_resolution_counts: Record<CitationResolutionFailure, number>;
}
const emptyResolutionDiagnostics = (): RetrievalResolutionDiagnostics => ({
  citation_resolution_counts: {
    outside_workspace_scope: 0,
    chunk_load_failed: 0,
    document_artifact_load_failed: 0,
    invalid_source_range: 0,
    source_text_mismatch: 0,
    section_mapping_missing: 0,
    rendered_range_mapping_failed: 0,
    rendered_text_mismatch: 0,
  },
});

export interface ResolvedRetrievedChunk extends RetrievedChunk {
  citations: CitableChunk[];
}

function resolveCitation(
  artifact: DocumentArtifact,
  chunk: Pick<Chunk, "content" | "start_at" | "end_at">,
  chunkId: string,
  score: number,
): CitableChunk | CitationResolutionFailure {
  const markdown = artifact.markdown;
  if (chunk.start_at < 0 || chunk.end_at <= chunk.start_at || chunk.end_at > markdown.length)
    return "invalid_source_range";
  if (markdown.slice(chunk.start_at, chunk.end_at) !== chunk.content) return "source_text_mismatch";
  const mapping = artifact.sectionMappings.find(
    (candidate) => chunk.start_at >= candidate.sourceStart && chunk.end_at <= candidate.sourceEnd,
  );
  if (!mapping) return "section_mapping_missing";
  const range = mapping.mapSourceRange(chunk.start_at, chunk.end_at);
  if (!range) return "rendered_range_mapping_failed";
  const section = artifact.document.sections.find(
    (candidate) => candidate.id === mapping.sectionId,
  );
  if (!section || section.markdown.slice(range.start, range.end) !== range.text)
    return "rendered_text_mismatch";
  return {
    chunkId,
    documentId: artifact.document.id,
    sectionId: mapping.sectionId,
    text: range.text,
    start: range.start,
    end: range.end,
    score,
  };
}

export async function resolveRetrievedChunks(
  results: readonly KnowledgeRetrieveResult[],
  allowedKnowledgeIds: ReadonlySet<string>,
  service: WeKnoraService,
  signal?: AbortSignal,
  diagnostics = emptyResolutionDiagnostics(),
): Promise<ResolvedRetrievedChunk[]> {
  const chunks = new Map<string, Promise<Chunk>>();
  const loadChunk = (chunkId: string) => {
    let chunk = chunks.get(chunkId);
    if (!chunk) {
      chunk = signal
        ? service.client.knowledge.getChunk(chunkId, { signal })
        : service.client.knowledge.getChunk(chunkId);
      chunks.set(chunkId, chunk);
    }
    return chunk;
  };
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
      const resolved: ResolvedRetrievedChunk = {
        chunkId: result.id,
        text: result.content,
        score: result.score,
        citations: [],
      };
      if (!allowedKnowledgeIds.has(result.knowledge_id)) {
        diagnostics.citation_resolution_counts.outside_workspace_scope += 1;
        return resolved;
      }
      const chunkIds = [
        ...new Set([
          result.id,
          ...(result.match_type === "direct_load" ? result.sub_chunk_id : []),
        ]),
      ];
      const citations = await Promise.all(
        chunkIds.map(async (chunkId) => {
          let chunk: Chunk;
          try {
            chunk = await loadChunk(chunkId);
          } catch (error) {
            if (signal?.aborted) throw error;
            diagnostics.citation_resolution_counts.chunk_load_failed += 1;
            return undefined;
          }
          if (
            chunk.id !== chunkId ||
            chunk.knowledge_id !== result.knowledge_id ||
            !allowedKnowledgeIds.has(chunk.knowledge_id)
          ) {
            diagnostics.citation_resolution_counts.outside_workspace_scope += 1;
            return undefined;
          }
          let artifact: DocumentArtifact;
          try {
            artifact = await loadDocument(chunk.knowledge_id);
          } catch (error) {
            if (signal?.aborted) throw error;
            diagnostics.citation_resolution_counts.document_artifact_load_failed += 1;
            return undefined;
          }
          const located = resolveCitation(artifact, chunk, chunkId, result.score);
          if (typeof located === "string") {
            diagnostics.citation_resolution_counts[located] += 1;
            return undefined;
          }
          return located;
        }),
      );
      resolved.citations = citations.filter(
        (citation): citation is CitableChunk => citation !== undefined,
      );
      return resolved;
    }),
  );
}

const sentenceTerminalPattern = /[.!?。！？]["'”’）)\]】》」』]*\s*$/u;
const nonEmptyLinePattern = /[^\r\n]+/g;
const hasLineBoundary = (value: string) => /\S[^\r\n]*[\r\n]+[^\r\n]*\S/u.test(value);

const exactImageLineRanges = (value: string): Array<{ start: number; end: number }> => {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const line of value.matchAll(nonEmptyLinePattern)) {
    const raw = line[0];
    const leading = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (isExactMarkdownImage(text)) {
      const start = (line.index ?? 0) + leading;
      ranges.push({ start, end: start + text.length });
    }
  }
  return ranges;
};
const isWholeUnsplittableChunk = (chunk: CitableChunk, start: number, end: number, text: string) =>
  start === chunk.start &&
  end === chunk.end &&
  !sentenceTerminalPattern.test(text) &&
  !hasLineBoundary(chunk.text);

export function splitEvidenceSentences(
  chunks: readonly CitableChunk[],
  limit = 60,
  diagnostics: SentenceSplitDiagnostics = emptySplitDiagnostics(),
): EvidenceSentence[] {
  const segmenter = new Intl.Segmenter(["zh-CN", "en"], { granularity: "sentence" });
  const sentences: EvidenceSentence[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const segments = [...segmenter.segment(chunk.text)];
    const imageLines = exactImageLineRanges(chunk.text);
    let imageLineIndex = 0;
    diagnostics.candidate_sentence_count += segments.length;
    for (let index = 0; index < segments.length; index += 1) {
      const first = segments[index];
      if (!first) continue;
      let segment = first.segment;
      const segmentStart = first.index;
      while (/\b(?:Mr|Mrs|Ms|Dr|Prof)\.\s*$/u.test(segment) && segments[index + 1]) {
        index += 1;
        segment += segments[index]?.segment;
      }
      for (const line of segment.matchAll(nonEmptyLinePattern)) {
        const raw = line[0];
        const leading = raw.length - raw.trimStart().length;
        const text = raw.trim();
        if (!text) {
          diagnostics.empty_fragment_count += 1;
          continue;
        }
        const relativeStart = segmentStart + (line.index ?? 0) + leading;
        const relativeEnd = relativeStart + text.length;
        while (imageLines[imageLineIndex]?.end <= relativeStart) imageLineIndex += 1;
        const imageLine = imageLines[imageLineIndex];
        if (imageLine && relativeStart >= imageLine.start && relativeEnd <= imageLine.end) continue;
        const start = chunk.start + relativeStart;
        const end = chunk.start + relativeEnd;
        if (isWholeUnsplittableChunk(chunk, start, end, text)) {
          diagnostics.unsplittable_chunk_count += 1;
          continue;
        }
        const key = `${chunk.documentId}\u0000${chunk.sectionId}\u0000${start}\u0000${end}`;
        if (seen.has(key)) {
          diagnostics.duplicate_sentence_count += 1;
          continue;
        }
        if (sentences.length === limit) {
          diagnostics.sentence_limit_reached = true;
          return sentences;
        }
        seen.add(key);
        sentences.push({ ...chunk, text, start, end, id: sentences.length + 1 });
      }
    }
  }
  return sentences;
}

export class InvalidKnowledgeScopeError extends Error {
  constructor() {
    super("Invalid knowledge scope");
  }
}

export class RetrievalConfigurationError extends Error {
  constructor() {
    super("Selected knowledge bases must share one configured summary model");
  }
}

export function withoutRetrieval(query: string): RetrievalContext {
  const startedAt = performance.now();
  logger.info("retrieval.completed", {
    outcome: "no_scope",
    query_chars: Array.from(query).length,
    attempt_count: 0,
    scoped_knowledge_base_count: 0,
    scoped_document_count: 0,
    result_count: 0,
    distinct_result_document_count: 0,
    resolved_chunk_count: 0,
    rejected_chunk_count: 0,
    citation_resolved_chunk_count: 0,
    uncitable_chunk_count: 0,
    citation_resolution_counts: emptyResolutionDiagnostics().citation_resolution_counts,
    input_chunk_count: 0,
    candidate_sentence_count: 0,
    evidence_sentence_count: 0,
    empty_fragment_count: 0,
    duplicate_sentence_count: 0,
    unsplittable_chunk_count: 0,
    sentence_limit: 60,
    sentence_limit_reached: false,
    upstream_duration_ms: 0,
    artifact_resolution_duration_ms: 0,
    sentence_split_duration_ms: 0,
    duration_ms: performance.now() - startedAt,
  });
  return { retrievedChunks: [], sentences: [] };
}

export async function retrieve(
  query: string,
  service: WeKnoraService,
  requestedKnowledgeIds?: readonly string[],
  signal?: AbortSignal,
): Promise<RetrievalContext> {
  const startedAt = performance.now();
  let upstreamDuration = 0;
  let attemptCount = 0;
  const catalog = await service.listKnowledgeCatalog();
  const files = catalog.files.filter(
    (file) => file.parseStatus === "completed" && file.enableStatus === "enabled",
  );
  const availableKnowledgeIds = [...new Set(files.map((file) => file.id))];
  const availableKnowledgeIdSet = new Set(availableKnowledgeIds);
  const knowledgeIds =
    requestedKnowledgeIds === undefined
      ? availableKnowledgeIds
      : [...new Set(requestedKnowledgeIds)];
  if (knowledgeIds.some((id) => !availableKnowledgeIdSet.has(id)))
    throw new InvalidKnowledgeScopeError();
  const selectedKnowledgeIdSet = new Set(knowledgeIds);
  const knowledgeBaseIds = [
    ...new Set(
      files
        .filter((file) => selectedKnowledgeIdSet.has(file.id))
        .map((file) => file.knowledgeBaseId),
    ),
  ];
  try {
    if (!knowledgeIds.length) return withoutRetrieval(query);
    const knowledgeBaseById = new Map(catalog.knowledgeBases.map((base) => [base.id, base]));
    const chatModelIds = new Set(
      knowledgeBaseIds.map((id) => knowledgeBaseById.get(id)?.summary_model_id?.trim() || ""),
    );
    if (chatModelIds.size !== 1 || chatModelIds.has("")) throw new RetrievalConfigurationError();
    const chatModelId = [...chatModelIds][0] as string;
    const input = {
      query,
      knowledge_ids: knowledgeIds,
      chat_model_id: chatModelId,
    };
    const upstreamStartedAt = performance.now();
    attemptCount = 1;
    const response = await (signal
      ? service.client.search.retrieve(input, { signal })
      : service.client.search.retrieve(input));
    const results = response.results;
    upstreamDuration = performance.now() - upstreamStartedAt;
    const resolutionStartedAt = performance.now();
    const resolutionDiagnostics = emptyResolutionDiagnostics();
    const chunks = await resolveRetrievedChunks(
      results,
      new Set(knowledgeIds),
      service,
      signal,
      resolutionDiagnostics,
    );
    const artifactResolutionDuration = performance.now() - resolutionStartedAt;
    const citableChunks = chunks.flatMap((chunk) => chunk.citations);
    const splitDiagnostics = emptySplitDiagnostics();
    const splitStartedAt = performance.now();
    const sentences = splitEvidenceSentences(citableChunks, 60, splitDiagnostics);
    const sentenceSplitDuration = performance.now() - splitStartedAt;
    logger.info("retrieval.completed", {
      outcome: "evidence_ready",
      query_chars: Array.from(query).length,
      attempt_count: attemptCount,
      scoped_knowledge_base_count: knowledgeBaseIds.length,
      scoped_document_count: knowledgeIds.length,
      result_count: results.length,
      distinct_result_document_count: new Set(results.map((result) => result.knowledge_id)).size,
      resolved_chunk_count: chunks.length,
      rejected_chunk_count: 0,
      citation_resolved_chunk_count: chunks.filter((chunk) => chunk.citations.length > 0).length,
      uncitable_chunk_count: chunks.filter((chunk) => chunk.citations.length === 0).length,
      citation_resolution_counts: resolutionDiagnostics.citation_resolution_counts,
      input_chunk_count: citableChunks.length,
      ...splitDiagnostics,
      evidence_sentence_count: sentences.length,
      sentence_limit: 60,
      upstream_duration_ms: upstreamDuration,
      artifact_resolution_duration_ms: artifactResolutionDuration,
      sentence_split_duration_ms: sentenceSplitDuration,
      duration_ms: performance.now() - startedAt,
    });
    return { retrievedChunks: chunks, sentences };
  } catch (error) {
    if (!signal?.aborted)
      logger.error("retrieval.failed", {
        ...errorFields(error, "retrieval_failed", true),
        attempt_count: attemptCount,
        upstream: {
          service: "weknora",
          operation: "search.retrieve",
          duration_ms: upstreamDuration || performance.now() - startedAt,
          attempt: attemptCount,
          timed_out: false,
          cancelled: false,
        },
        duration_ms: performance.now() - startedAt,
      });
    throw error;
  }
}
