import {
  type KnowledgeRetrieveData,
  type KnowledgeRetrieveHistoryMessage,
  type KnowledgeRetrieveIntent,
  type KnowledgeRetrieveResult,
  WeKnoraApiError,
} from "@sjtu-knowledge/weknora-sdk";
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
  rewriteQuery: string;
  intent: KnowledgeRetrieveIntent | "no_scope";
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
    document_artifact_load_failed: 0,
    invalid_source_range: 0,
    source_text_mismatch: 0,
    section_mapping_missing: 0,
    rendered_range_mapping_failed: 0,
    rendered_text_mismatch: 0,
  },
});

export interface ResolvedRetrievedChunk extends RetrievedChunk {
  citation?: CitableChunk;
}

function resolveCitation(
  artifact: DocumentArtifact,
  chunk: Pick<KnowledgeRetrieveResult, "content" | "start_at" | "end_at">,
  result: KnowledgeRetrieveResult,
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
    chunkId: result.id,
    documentId: artifact.document.id,
    sectionId: mapping.sectionId,
    text: range.text,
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
  diagnostics = emptyResolutionDiagnostics(),
): Promise<ResolvedRetrievedChunk[]> {
  const unexpected = results.find((result) => !allowedKnowledgeIds.has(result.knowledge_id));
  if (unexpected)
    throw new Error(`Retrieve result outside workspace scope: ${unexpected.knowledge_id}`);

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
      };
      let artifact: DocumentArtifact;
      try {
        artifact = await loadDocument(result.knowledge_id);
      } catch (error) {
        if (signal?.aborted) throw error;
        diagnostics.citation_resolution_counts.document_artifact_load_failed += 1;
        return resolved;
      }
      const located = resolveCitation(artifact, result, result);
      if (typeof located === "string") {
        diagnostics.citation_resolution_counts[located] += 1;
        return resolved;
      }
      resolved.citation = located;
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

const queryUnderstandingUnavailable = (error: unknown): boolean =>
  error instanceof WeKnoraApiError && /exactly one default KnowledgeQA model/i.test(error.message);

export async function retrieve(
  query: string,
  service: WeKnoraService,
  history: KnowledgeRetrieveHistoryMessage[],
  signal?: AbortSignal,
): Promise<RetrievalContext> {
  const startedAt = performance.now();
  let upstreamDuration = 0;
  let attemptCount = 0;
  let queryUnderstandingFallback = false;
  try {
    const files = (await service.listKnowledgeFiles()).filter(
      (file) => file.parseStatus === "completed" && file.enableStatus === "enabled",
    );
    const knowledgeIds = [...new Set(files.map((file) => file.id))];
    const knowledgeBaseIds = [...new Set(files.map((file) => file.knowledgeBaseId))];
    if (!knowledgeIds.length) {
      logger.info("retrieval.completed", {
        outcome: "no_scope",
        intent: "no_scope",
        query_chars: Array.from(query).length,
        rewrite_query_chars: Array.from(query).length,
        query_rewritten: false,
        query_understanding_enabled: false,
        query_understanding_fallback: false,
        query_expansion_enabled: false,
        attempt_count: 0,
        scoped_knowledge_base_count: 0,
        scoped_document_count: 0,
        result_count: 0,
        distinct_result_document_count: 0,
        ignored_result_count: 0,
        resolved_chunk_count: 0,
        rejected_chunk_count: 0,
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
      });
      return { rewriteQuery: query, intent: "no_scope", retrievedChunks: [], sentences: [] };
    }
    const input = {
      query,
      knowledge_base_ids: knowledgeBaseIds,
      knowledge_ids: knowledgeIds,
      history,
      enable_query_understand: true,
      enable_query_expansion: true,
    };
    let response: KnowledgeRetrieveData;
    const upstreamStartedAt = performance.now();
    try {
      attemptCount = 1;
      response = await (signal
        ? service.client.search.retrieve(input, { signal })
        : service.client.search.retrieve(input));
    } catch (error) {
      if (!queryUnderstandingUnavailable(error)) throw error;
      queryUnderstandingFallback = true;
      attemptCount = 2;
      response = await (signal
        ? service.client.search.retrieve({ ...input, enable_query_understand: false }, { signal })
        : service.client.search.retrieve({ ...input, enable_query_understand: false }));
    }
    upstreamDuration = performance.now() - upstreamStartedAt;
    const retrievesKnowledgeContext: Readonly<Record<string, true>> = {
      kb_search: true,
      clarification: true,
      summarize: true,
      follow_up: true,
      doc_only: true,
      image_only: true,
    };
    if (!retrievesKnowledgeContext[response.intent]) {
      const retrievedChunks = response.results.map((result) => ({
        chunkId: result.id,
        text: result.content,
        score: result.score,
      }));
      logger.info("retrieval.completed", {
        outcome: "non_citable_intent",
        intent: response.intent,
        query_chars: Array.from(query).length,
        rewrite_query_chars: Array.from(response.rewrite_query).length,
        query_rewritten: response.rewrite_query !== query,
        query_understanding_enabled: !queryUnderstandingFallback,
        query_understanding_fallback: queryUnderstandingFallback,
        query_expansion_enabled: true,
        attempt_count: attemptCount,
        scoped_knowledge_base_count: knowledgeBaseIds.length,
        scoped_document_count: knowledgeIds.length,
        result_count: response.results.length,
        distinct_result_document_count: new Set(
          response.results.map((result) => result.knowledge_id),
        ).size,
        ignored_result_count: 0,
        resolved_chunk_count: retrievedChunks.length,
        rejected_chunk_count: 0,
        input_chunk_count: 0,
        candidate_sentence_count: 0,
        evidence_sentence_count: 0,
        empty_fragment_count: 0,
        duplicate_sentence_count: 0,
        unsplittable_chunk_count: 0,
        sentence_limit: 60,
        sentence_limit_reached: false,
        upstream_duration_ms: upstreamDuration,
        artifact_resolution_duration_ms: 0,
        sentence_split_duration_ms: 0,
      });
      return {
        rewriteQuery: response.rewrite_query,
        intent: response.intent,
        retrievedChunks,
        sentences: [],
      };
    }
    const resolutionStartedAt = performance.now();
    const resolutionDiagnostics = emptyResolutionDiagnostics();
    const chunks = await resolveRetrievedChunks(
      response.results,
      new Set(knowledgeIds),
      service,
      signal,
      resolutionDiagnostics,
    );
    const artifactResolutionDuration = performance.now() - resolutionStartedAt;
    const citableChunks = chunks.flatMap((chunk) => (chunk.citation ? [chunk.citation] : []));
    const splitDiagnostics = emptySplitDiagnostics();
    const splitStartedAt = performance.now();
    const sentences = splitEvidenceSentences(citableChunks, 60, splitDiagnostics);
    const sentenceSplitDuration = performance.now() - splitStartedAt;
    logger.info("retrieval.completed", {
      outcome: "evidence_ready",
      intent: response.intent,
      query_chars: Array.from(query).length,
      rewrite_query_chars: Array.from(response.rewrite_query).length,
      query_rewritten: response.rewrite_query !== query,
      query_understanding_enabled: !queryUnderstandingFallback,
      query_understanding_fallback: queryUnderstandingFallback,
      query_expansion_enabled: true,
      attempt_count: attemptCount,
      scoped_knowledge_base_count: knowledgeBaseIds.length,
      scoped_document_count: knowledgeIds.length,
      result_count: response.results.length,
      distinct_result_document_count: new Set(response.results.map((result) => result.knowledge_id))
        .size,
      ignored_result_count: 0,
      resolved_chunk_count: chunks.length,
      rejected_chunk_count: 0,
      citation_resolved_chunk_count: citableChunks.length,
      uncitable_chunk_count: chunks.length - citableChunks.length,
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
    return {
      rewriteQuery: response.rewrite_query,
      intent: response.intent,
      retrievedChunks: chunks,
      sentences,
    };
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
