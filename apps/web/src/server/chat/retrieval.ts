import { createHash } from "node:crypto";
import type {
  Chunk,
  ContentSegment,
  KnowledgeRetrieveHistoryMessage,
  KnowledgeRetrieveResult,
  KnowledgeRetrieveTagMention,
} from "@sjtu-knowledge/weknora-sdk";
import { isTimeoutError } from "ky";
import type {
  CitationSpan,
  CitationUnitKind,
  RetrievalResultMembership,
  SourceReferenceV2,
} from "@/shared/contracts";
import { type DocumentArtifact, getDocumentArtifact } from "../documents/catalog";
import {
  firstCodeRange,
  insideCode,
  markdownCodeRanges,
  overlapsCode,
} from "../documents/markdown-code";
import { errorFields, logger } from "../logging";
import type { WeKnoraService } from "../weknora/client";

export type LocatorFailure = NonNullable<SourceReferenceV2["locatorFailure"]>;

export interface CitationUnit {
  modelId: number;
  fingerprint: string;
  kind: CitationUnitKind;
  text: string;
  rawSnapshot: string;
  memberships: RetrievalResultMembership[];
  spans: CitationSpan[];
  locatorFailure?: LocatorFailure;
}

export interface RetrievalResultGroup {
  resultId: string;
  rank: number;
  score: number;
  unitIds: number[];
}

export interface UncitableContext {
  resultId: string;
  rank: number;
  score: number;
  text: string;
}

export interface RawRetrievalSnapshot {
  resultId: string;
  knowledgeId: string;
  rank: number;
  score: number;
  matchType: string;
  subChunkIds: string[];
  content: string;
  unitFingerprints: string[];
}

export interface RetrievalContext {
  units: CitationUnit[];
  results: RetrievalResultGroup[];
  uncitableContexts: UncitableContext[];
  snapshots: RawRetrievalSnapshot[];
}

interface BuiltRetrievalContext extends RetrievalContext {
  invalidChunkCount: number;
}

interface ProjectedChar {
  value: string;
  relativeCodeUnitStart: number;
  relativeCodeUnitEnd: number;
}

interface ProjectedUnit {
  kind: CitationUnitKind;
  text: string;
  raw: string;
  relativeCodeUnitStart: number;
  relativeCodeUnitEnd: number;
}

interface SegmentProjection {
  result: KnowledgeRetrieveResult & { content_segments?: ContentSegment[] };
  rank: number;
  segment: ContentSegment;
  segmentIndex: number;
  units: ProjectedUnit[];
}

const semanticProjectionVersion = 6;
const imagePattern = /!\[([^\]]*)\]\(([^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g;
const sentenceTerminalPattern = /[.!?。！？]["'”’）)\]】》」』]*\s*$/u;
const structureLinePattern = /^(?:#{1,6}\s+|[-+*]\s+|\d+[.)]\s+|```|~~~|>\s*|\|)/u;

export class InvalidKnowledgeScopeError extends Error {
  constructor() {
    super("Invalid knowledge scope");
  }
}

export class RetrievalConfigurationError extends Error {
  constructor(message = "Selected knowledge bases must share one configured summary model") {
    super(message);
  }
}

export class RetrievalTimeoutError extends Error {
  readonly code = "retrieval_timeout";

  constructor(
    readonly timeoutMs: number,
    options?: ErrorOptions,
  ) {
    super("资料检索超时，请重试。", options);
    this.name = "RetrievalTimeoutError";
  }
}

const retrievalTimeoutMs = (): number => {
  const name = "WEKNORA_RETRIEVAL_TIMEOUT_MS";
  const value = process.env[name];
  if (value === undefined) return 130_000;
  if (!/^\d+$/.test(value)) throw new RetrievalConfigurationError(`${name} must be an integer`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 31_000 || parsed > 600_000)
    throw new RetrievalConfigurationError(`${name} is outside the supported range`);
  return parsed;
};

const hash = (parts: readonly string[]): string => {
  const digest = createHash("sha256");
  for (const part of parts) digest.update(`${part.length}:${part}`);
  return digest.digest("hex");
};

const trimProjected = (chars: readonly ProjectedChar[]): ProjectedChar[] => {
  let start = 0;
  let end = chars.length;
  while (start < end && /\s/u.test(chars[start]?.value ?? "")) start += 1;
  while (end > start && /\s/u.test(chars[end - 1]?.value ?? "")) end -= 1;
  return chars.slice(start, end);
};

const visibleMarkdownChars = (
  raw: string,
  offset: number,
  content: string,
  inlineCode: ReturnType<typeof markdownCodeRanges>["inline"],
): ProjectedChar[] => {
  const excluded = new Set<number>();
  const codeText = new Set<number>();
  const exclude = (start: number, end: number) => {
    for (let index = start; index < end; index += 1) excluded.add(index);
  };
  const overlapsCodeText = (start: number, end: number) => {
    for (let index = start; index < end; index += 1) {
      if (codeText.has(index)) return true;
    }
    return false;
  };

  const prefix = /^(?: {0,3})(?:#{1,6}(?=\s)|[-+*](?=\s)|\d+[.)](?=\s)|>(?=\s|$))/u.exec(raw);
  if (prefix) exclude(prefix.index, prefix.index + prefix[0].length);

  // A code span can cross lines: remove its delimiters but retain original offsets.
  for (let index = firstCodeRange(inlineCode, offset); index < inlineCode.length; index += 1) {
    const range = inlineCode[index];
    if (range.start >= offset + raw.length) break;
    let delimiterLength = 0;
    while (content[range.start + delimiterLength] === "`") delimiterLength += 1;
    exclude(
      Math.max(0, range.start - offset),
      Math.min(raw.length, range.start + delimiterLength - offset),
    );
    exclude(
      Math.max(0, range.end - delimiterLength - offset),
      Math.min(raw.length, range.end - offset),
    );
    for (
      let index = Math.max(0, range.start + delimiterLength - offset);
      index < Math.min(raw.length, range.end - delimiterLength - offset);
      index += 1
    ) {
      codeText.add(index);
    }
  }

  for (const match of raw.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) {
    const start = match.index ?? 0;
    const labelLength = match[1]?.length ?? 0;
    if (overlapsCodeText(start, start + match[0].length)) continue;
    exclude(start, start + 1);
    exclude(start + 1 + labelLength, start + match[0].length);
  }

  for (const pattern of [
    /\*\*(?=\S)[^*\n]*?\S\*\*/g,
    /__(?=\S)[^_\n]*?\S__/g,
    /~~(?=\S)[^~\n]*?\S~~/g,
  ]) {
    for (const match of raw.matchAll(pattern)) {
      const start = match.index ?? 0;
      if (overlapsCodeText(start, start + match[0].length)) continue;
      exclude(start, start + 2);
      exclude(start + match[0].length - 2, start + match[0].length);
    }
  }
  for (const pattern of [
    /(?<![*\p{L}\p{N}])\*(?!\*)(?=\S)([^\n]*?\S)\*(?![*\p{L}\p{N}])/gu,
    /(?<![_\p{L}\p{N}])_(?!_)(?=\S)([^\n]*?\S)_(?![_\p{L}\p{N}])/gu,
  ]) {
    for (const match of raw.matchAll(pattern)) {
      const start = match.index ?? 0;
      if (overlapsCodeText(start, start + match[0].length)) continue;
      exclude(start, start + 1);
      exclude(start + match[0].length - 1, start + match[0].length);
    }
  }

  if (/^\s*\|.*\|\s*$/u.test(raw)) {
    for (let index = 0; index < raw.length; index += 1) {
      if (raw[index] === "|" && !codeText.has(index)) excluded.add(index);
    }
  }

  const chars: ProjectedChar[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    if (excluded.has(index)) continue;
    chars.push({
      value: raw[index] ?? "",
      relativeCodeUnitStart: offset + index,
      relativeCodeUnitEnd: offset + index + 1,
    });
  }
  return chars;
};

const unitFromChars = (
  kind: CitationUnitKind,
  chars: readonly ProjectedChar[],
  raw: string,
): ProjectedUnit | undefined => {
  const trimmed = trimProjected(chars);
  const first = trimmed[0];
  const last = trimmed.at(-1);
  if (!first || !last) return undefined;
  const text = trimmed
    .map((char) => char.value)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return undefined;
  return {
    kind,
    text,
    raw: raw.slice(first.relativeCodeUnitStart, last.relativeCodeUnitEnd),
    relativeCodeUnitStart: first.relativeCodeUnitStart,
    relativeCodeUnitEnd: last.relativeCodeUnitEnd,
  };
};

export function projectCitationUnits(content: string): ProjectedUnit[] {
  const units: ProjectedUnit[] = [];
  const segmenter = new Intl.Segmenter(["zh-CN", "en"], { granularity: "sentence" });
  const code = markdownCodeRanges(content);
  const projectText = (raw: string, offset: number) => {
    for (const lineMatch of raw.matchAll(/[^\r\n]+/g)) {
      const line = lineMatch[0];
      const lineOffset = offset + (lineMatch.index ?? 0);
      if (code.fenceLines.has(lineOffset)) continue;
      const chars = overlapsCode(code.fences, lineOffset, lineOffset + line.length)
        ? line.split("").map((value, index) => ({
            value,
            relativeCodeUnitStart: lineOffset + index,
            relativeCodeUnitEnd: lineOffset + index + 1,
          }))
        : visibleMarkdownChars(line, lineOffset, content, code.inline);
      const visible = chars.map((char) => char.value).join("");
      if (!visible.trim()) continue;
      const sentences = [...segmenter.segment(visible)];
      let sentenceIndex = 0;
      while (sentenceIndex < sentences.length) {
        const first = sentences[sentenceIndex];
        if (!first) {
          sentenceIndex += 1;
          continue;
        }
        let endIndex = first.index + first.segment.length;
        // Segmenter may split at punctuation inside code, such as the `!` in `![x](y)`.
        while (
          sentences[sentenceIndex + 1] &&
          (/\b(?:Mr|Mrs|Ms|Dr|Prof)\.\s*$/u.test(visible.slice(first.index, endIndex)) ||
            insideCode(code.code, chars[endIndex]?.relativeCodeUnitStart ?? -1))
        ) {
          sentenceIndex += 1;
          const next = sentences[sentenceIndex];
          endIndex = (next?.index ?? endIndex) + (next?.segment.length ?? 0);
        }
        const unit = unitFromChars(
          sentenceTerminalPattern.test(visible.slice(first.index, endIndex)) &&
            !structureLinePattern.test(line.trimStart())
            ? "sentence"
            : "structure",
          chars.slice(first.index, endIndex),
          content,
        );
        if (unit) units.push(unit);
        sentenceIndex += 1;
      }
    }
  };

  let cursor = 0;
  for (const match of content.matchAll(imagePattern)) {
    const start = match.index ?? 0;
    // Code examples containing image syntax are evidence, not embedded images.
    if (overlapsCode(code.code, start, start + 1)) continue;
    projectText(content.slice(cursor, start), cursor);
    cursor = start + match[0].length;
  }
  projectText(content.slice(cursor), cursor);
  return units;
}

const locateSegment = async (
  projection: SegmentProjection,
  loadArtifact: (knowledgeId: string) => Promise<DocumentArtifact>,
  signal?: AbortSignal,
): Promise<{ spans: CitationSpan[]; failure?: LocatorFailure }> => {
  const { segment, units } = projection;
  if (!units.length) return { spans: [] };
  let artifact: DocumentArtifact;
  try {
    artifact = await loadArtifact(segment.knowledge_id);
  } catch (error) {
    if (signal?.aborted) throw error;
    return { spans: [], failure: "artifact_load_failed" };
  }
  if (!Number.isSafeInteger(artifact.document.parseAttempt) || artifact.document.parseAttempt <= 0)
    return { spans: [], failure: "artifact_load_failed" };
  const segmentCodeUnitRange = artifact.sourceOffsetIndex.codeUnitRange(
    segment.source_start,
    segment.source_end,
  );
  if (!segmentCodeUnitRange) return { spans: [], failure: "invalid_source_range" };
  if (
    artifact.markdown.slice(segmentCodeUnitRange.start, segmentCodeUnitRange.end) !== segment.text
  )
    return { spans: [], failure: "source_text_mismatch" };

  const spans: CitationSpan[] = [];
  for (const unit of units) {
    const sourceStart = segmentCodeUnitRange.start + unit.relativeCodeUnitStart;
    const sourceEnd = segmentCodeUnitRange.start + unit.relativeCodeUnitEnd;
    if (artifact.markdown.slice(sourceStart, sourceEnd) !== unit.raw)
      return { spans: [], failure: "source_text_mismatch" };
    const mapping = artifact.sectionMappings.find(
      (candidate) => sourceStart >= candidate.sourceStart && sourceEnd <= candidate.sourceEnd,
    );
    if (!mapping) return { spans: [], failure: "section_mapping_missing" };
    const rendered = mapping.mapSourceRange(sourceStart, sourceEnd);
    if (!rendered) return { spans: [], failure: "rendered_range_mapping_failed" };
    const section = artifact.document.sections.find(
      (candidate) => candidate.id === mapping.sectionId,
    );
    if (!section || section.markdown.slice(rendered.start, rendered.end) !== rendered.text)
      return { spans: [], failure: "rendered_text_mismatch" };
    spans.push({
      documentId: artifact.document.id,
      sectionId: mapping.sectionId,
      chunkId: segment.chunk_id,
      parseAttempt: artifact.document.parseAttempt,
      revision: artifact.revision,
      source: { start: sourceStart, end: sourceEnd, text: unit.raw },
      rendered,
    });
  }
  return { spans };
};

const fingerprint = (
  unit: ProjectedUnit,
  projection: SegmentProjection,
  span: CitationSpan | undefined,
  failure: LocatorFailure | undefined,
): string =>
  hash([
    `citation-unit-v${semanticProjectionVersion}`,
    unit.kind,
    unit.text,
    ...(span
      ? [
          span.documentId,
          span.sectionId,
          String(span.source.start),
          String(span.source.end),
          span.revision.markdownSha256,
          span.revision.imageManifestSha256 ?? "missing",
          String(span.revision.mappingSchemaVersion),
        ]
      : [
          projection.segment.knowledge_id,
          projection.result.id,
          String(projection.segmentIndex),
          projection.segment.chunk_id,
          String(projection.segment.source_start),
          String(projection.segment.source_end),
          failure ?? "unlocated",
        ]),
  ]);

const validateResultIdentities = (
  results: readonly (KnowledgeRetrieveResult & { content_segments?: ContentSegment[] })[],
  selected: ReadonlySet<string>,
): void => {
  for (const result of results) {
    if (!selected.has(result.knowledge_id)) throw new InvalidKnowledgeScopeError();
    const segments = Array.isArray(result.content_segments) ? result.content_segments : [];
    if (
      segments.some(
        (segment) =>
          segment.knowledge_id !== result.knowledge_id || !selected.has(segment.knowledge_id),
      )
    )
      throw new InvalidKnowledgeScopeError();
  }
};

const checkChunks = async (
  projections: readonly SegmentProjection[],
  service: WeKnoraService,
  signal?: AbortSignal,
): Promise<number> => {
  const unique = new Map<string, SegmentProjection>();
  for (const projection of projections)
    if (!unique.has(projection.segment.chunk_id))
      unique.set(projection.segment.chunk_id, projection);
  let invalidChunkCount = 0;
  await Promise.all(
    [...unique.values()].map(async (projection) => {
      const { segment, result, rank, segmentIndex } = projection;
      let failureKind: "load_failed" | "chunk_id_mismatch" | "knowledge_id_mismatch" | undefined;
      try {
        const chunk: Chunk = await (signal
          ? service.client.knowledge.getChunk(segment.chunk_id, { signal })
          : service.client.knowledge.getChunk(segment.chunk_id));
        if (chunk.id !== segment.chunk_id) failureKind = "chunk_id_mismatch";
        else if (chunk.knowledge_id !== segment.knowledge_id) failureKind = "knowledge_id_mismatch";
      } catch (error) {
        if (signal?.aborted) throw error;
        failureKind = "load_failed";
      }
      if (!failureKind) return;
      invalidChunkCount += 1;
      logger.warn("retrieval.content_segment_chunk_invalid", {
        result_id: result.id,
        rank,
        segment_index: segmentIndex,
        chunk_id: segment.chunk_id,
        knowledge_id: segment.knowledge_id,
        failure_kind: failureKind,
      });
    }),
  );
  return invalidChunkCount;
};

export function withoutRetrieval(query: string): RetrievalContext {
  logger.info("retrieval.completed", {
    outcome: "no_scope",
    query_chars: Array.from(query).length,
    result_count: 0,
    citation_unit_count: 0,
  });
  return { units: [], results: [], uncitableContexts: [], snapshots: [] };
}

export async function buildRetrievalContext(
  resultsInput: readonly KnowledgeRetrieveResult[],
  selected: ReadonlySet<string>,
  service: WeKnoraService,
  signal?: AbortSignal,
): Promise<BuiltRetrievalContext> {
  const resultsInputWithOptionalSegments = resultsInput as readonly (
    | KnowledgeRetrieveResult
    | (Omit<KnowledgeRetrieveResult, "content_segments"> & { content_segments?: ContentSegment[] })
  )[];
  validateResultIdentities(resultsInputWithOptionalSegments, selected);
  const artifactCache = new Map<string, Promise<DocumentArtifact>>();
  const loadArtifact = (knowledgeId: string) => {
    let pending = artifactCache.get(knowledgeId);
    if (!pending) {
      pending = getDocumentArtifact(knowledgeId, service, signal);
      artifactCache.set(knowledgeId, pending);
    }
    return pending;
  };

  const projections: SegmentProjection[] = [];
  const uncitableContexts: UncitableContext[] = [];
  for (const [resultIndex, result] of resultsInputWithOptionalSegments.entries()) {
    const rank = resultIndex + 1;
    const segments = Array.isArray(result.content_segments) ? result.content_segments : [];
    if (!segments.length) {
      if (result.content) {
        uncitableContexts.push({
          resultId: result.id,
          rank,
          score: result.score,
          text: result.content,
        });
        logger.warn("retrieval.result_segments_missing", {
          result_id: result.id,
          rank,
          knowledge_id: result.knowledge_id,
          content_chars: result.content.length,
        });
      } else {
        logger.warn("retrieval.result_has_no_supported_units", {
          result_id: result.id,
          rank,
          knowledge_id: result.knowledge_id,
        });
      }
      continue;
    }
    let supportedUnitCount = 0;
    for (const [segmentIndex, segment] of segments.entries()) {
      if (segment.source_start === 0 && segment.source_end === 0) {
        if (segment.text) {
          uncitableContexts.push({
            resultId: result.id,
            rank,
            score: result.score,
            text: segment.text,
          });
        }
        continue;
      }
      const units = projectCitationUnits(segment.text);
      supportedUnitCount += units.length;
      projections.push({ result, rank, segment, segmentIndex, units });
    }
    if (!supportedUnitCount)
      logger.warn("retrieval.result_has_no_supported_units", {
        result_id: result.id,
        rank,
        knowledge_id: result.knowledge_id,
      });
  }

  const located = await Promise.all(
    projections.map((projection) => locateSegment(projection, loadArtifact, signal)),
  );
  for (const [projectionIndex, projection] of projections.entries()) {
    if (!located[projectionIndex]?.failure) continue;
    uncitableContexts.push({
      resultId: projection.result.id,
      rank: projection.rank,
      score: projection.result.score,
      text: projection.segment.text,
    });
  }
  const invalidChunkCount = await checkChunks(projections, service, signal);
  const unitsByFingerprint = new Map<string, CitationUnit>();
  const groupFingerprints = resultsInputWithOptionalSegments.map(() => [] as string[]);
  for (const [projectionIndex, projection] of projections.entries()) {
    const location = located[projectionIndex] ?? {
      spans: [],
      failure: "artifact_load_failed" as const,
    };
    const membership = {
      resultId: projection.result.id,
      rank: projection.rank,
      score: projection.result.score,
    };
    for (const [unitIndex, unit] of projection.units.entries()) {
      const span = location.spans[unitIndex];
      if (!span) continue;
      const value = fingerprint(unit, projection, span, undefined);
      let citation = unitsByFingerprint.get(value);
      if (!citation) {
        citation = {
          modelId: 0,
          fingerprint: value,
          kind: unit.kind,
          text: unit.text,
          rawSnapshot: unit.raw,
          memberships: [],
          spans: [span],
        };
        unitsByFingerprint.set(value, citation);
      }
      if (!citation.memberships.some((item) => item.resultId === projection.result.id))
        citation.memberships.push(membership);
      const fingerprints = groupFingerprints[projection.rank - 1];
      if (fingerprints && !fingerprints.includes(value)) fingerprints.push(value);
    }
  }

  const units = [...unitsByFingerprint.values()];
  units.forEach((unit, index) => {
    unit.modelId = index + 1;
  });
  const ids = new Map(units.map((unit) => [unit.fingerprint, unit.modelId]));
  const results = resultsInputWithOptionalSegments.map((result, index) => ({
    resultId: result.id,
    rank: index + 1,
    score: result.score,
    unitIds: (groupFingerprints[index] ?? []).map((value) => ids.get(value) as number),
  }));
  const snapshots = resultsInputWithOptionalSegments.map(
    (result, index): RawRetrievalSnapshot => ({
      resultId: result.id,
      knowledgeId: result.knowledge_id,
      rank: index + 1,
      score: result.score,
      matchType: result.match_type,
      subChunkIds: [...new Set(result.sub_chunk_id ?? [])],
      content: result.content,
      unitFingerprints: groupFingerprints[index] ?? [],
    }),
  );
  return { units, results, uncitableContexts, snapshots, invalidChunkCount };
}

export interface RetrievalScope {
  knowledgeBaseId?: string;
  knowledgeBaseIds?: readonly string[];
  knowledgeIds?: readonly string[];
  tagIds?: readonly string[];
  mentionedItems?: readonly KnowledgeRetrieveTagMention[];
}

export async function retrieve(
  query: string,
  service: WeKnoraService,
  scope: RetrievalScope = {},
  signal?: AbortSignal,
  history?: readonly KnowledgeRetrieveHistoryMessage[],
): Promise<RetrievalContext> {
  if (scope.tagIds?.length && scope.knowledgeBaseId === undefined)
    throw new InvalidKnowledgeScopeError();
  const startedAt = performance.now();
  let attemptCount = 0;
  try {
    const catalog = await service.listKnowledgeCatalog();
    const files = catalog.files.filter(
      (file) => file.parseStatus === "completed" && file.enableStatus === "enabled",
    );
    const availableIds = [...new Set(files.map((file) => file.id))];
    const available = new Set(availableIds);
    const requestedKnowledgeIds = [...new Set(scope.knowledgeIds ?? [])];
    if (requestedKnowledgeIds.some((id) => !available.has(id)))
      throw new InvalidKnowledgeScopeError();
    const requestedBaseIds = [
      ...new Set([
        ...(scope.knowledgeBaseId ? [scope.knowledgeBaseId] : []),
        ...(scope.knowledgeBaseIds ?? []),
        ...(scope.mentionedItems ?? []).map((item) => item.kb_id),
      ]),
    ];
    // Validate inferred parent KBs without expanding a document selection to its siblings.
    const referencedBaseIds = [
      ...new Set([
        ...requestedBaseIds,
        ...files
          .filter((file) => requestedKnowledgeIds.includes(file.id))
          .map((file) => file.knowledgeBaseId),
      ]),
    ];
    const bases = new Map(catalog.knowledgeBases.map((base) => [base.id, base]));
    if (referencedBaseIds.some((id) => !bases.has(id))) throw new InvalidKnowledgeScopeError();
    const hasExplicitScope =
      scope.knowledgeBaseId !== undefined ||
      scope.knowledgeBaseIds !== undefined ||
      scope.knowledgeIds !== undefined ||
      scope.tagIds !== undefined ||
      scope.mentionedItems !== undefined;
    const selectedIds = hasExplicitScope
      ? files
          .filter(
            (file) =>
              requestedKnowledgeIds.includes(file.id) ||
              requestedBaseIds.includes(file.knowledgeBaseId),
          )
          .map((file) => file.id)
      : availableIds;
    if (!selectedIds.length) return withoutRetrieval(query);
    const selected = new Set(selectedIds);
    const modelBaseIds = [
      ...new Set(files.filter((file) => selected.has(file.id)).map((file) => file.knowledgeBaseId)),
    ];
    const modelIds = new Set(
      modelBaseIds.map((id) => bases.get(id)?.summary_model_id?.trim() || ""),
    );
    if (modelIds.size !== 1 || modelIds.has("")) throw new RetrievalConfigurationError();
    const timeoutMs = retrievalTimeoutMs();
    attemptCount = 1;
    const response = await service.client.search
      .retrieve(
        {
          query,
          ...(scope.knowledgeBaseId ? { knowledge_base_id: scope.knowledgeBaseId } : {}),
          ...(scope.knowledgeBaseIds ? { knowledge_base_ids: [...scope.knowledgeBaseIds] } : {}),
          ...(scope.knowledgeIds ? { knowledge_ids: requestedKnowledgeIds } : {}),
          ...(scope.tagIds ? { tag_ids: [...scope.tagIds] } : {}),
          ...(scope.mentionedItems ? { mentioned_items: [...scope.mentionedItems] } : {}),
          ...(!hasExplicitScope ? { knowledge_ids: availableIds } : {}),
          chat_model_id: [...modelIds][0],
          ...(history?.length ? { history: [...history] } : {}),
        },
        { ...(signal ? { signal } : {}), timeout: timeoutMs },
      )
      .catch((error: unknown) => {
        if (isTimeoutError(error)) throw new RetrievalTimeoutError(timeoutMs, { cause: error });
        throw error;
      });

    const context = await buildRetrievalContext(response.results, selected, service, signal);
    logger.info("retrieval.completed", {
      outcome: "citation_units_ready",
      query_chars: Array.from(query).length,
      attempt_count: attemptCount,
      result_count: context.results.length,
      citation_unit_count: context.units.length,
      located_unit_count: context.units.filter((unit) => unit.spans.length > 0).length,
      snapshot_only_unit_count: context.units.filter((unit) => unit.spans.length === 0).length,
      uncitable_context_count: context.uncitableContexts.length,
      invalid_chunk_count: context.invalidChunkCount,
      duration_ms: performance.now() - startedAt,
    });
    return {
      units: context.units,
      results: context.results,
      uncitableContexts: context.uncitableContexts,
      snapshots: context.snapshots,
    };
  } catch (error) {
    if (!signal?.aborted)
      logger.error("retrieval.failed", {
        ...errorFields(error, "retrieval_failed", true),
        attempt_count: attemptCount,
        ...(attemptCount
          ? { upstream: { operation: "search.retrieve", attempt: attemptCount } }
          : {}),
        duration_ms: performance.now() - startedAt,
      });
    throw error;
  }
}
