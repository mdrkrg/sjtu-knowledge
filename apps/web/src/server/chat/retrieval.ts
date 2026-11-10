import { createHash } from "node:crypto";
import type {
  Chunk,
  Citation,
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
  emptyCitationCount: number;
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

interface CitationProjection {
  result: KnowledgeRetrieveResult;
  rank: number;
  citation: Citation;
  citationIndex: number;
  units: ProjectedUnit[];
}

/** Locator failure kinds that never persist on a unit because the citation is adopted as uncitable text. */
type CitationLocatorFailure =
  | LocatorFailure
  | "artifact_unavailable"
  | "artifact_revision_mismatch";

interface LocatedCitation {
  spans: CitationSpan[];
  failure?: LocatorFailure;
}

interface AdoptedResult {
  result: KnowledgeRetrieveResult;
  rank: number;
  projections: CitationProjection[];
  located: { projection: CitationProjection; spans: CitationSpan[] }[];
  uncitable: UncitableContext[];
  /** Locatable citations whose text projects no supported unit (for example image-only text). */
  emptyCitationCount: number;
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

const locateCitation = (
  projection: CitationProjection,
  artifact: DocumentArtifact,
): LocatedCitation => {
  const { citation, units } = projection;
  if (!units.length) return { spans: [] };
  if (!Number.isSafeInteger(artifact.document.parseAttempt) || artifact.document.parseAttempt <= 0)
    return { spans: [], failure: "artifact_load_failed" };
  const citationCodeUnitRange = artifact.sourceOffsetIndex.codeUnitRange(
    citation.start_at,
    citation.end_at,
  );
  if (!citationCodeUnitRange) return { spans: [], failure: "invalid_source_range" };
  if (
    artifact.markdown.slice(citationCodeUnitRange.start, citationCodeUnitRange.end) !==
    citation.text
  )
    return { spans: [], failure: "source_text_mismatch" };

  const spans: CitationSpan[] = [];
  for (const unit of units) {
    const sourceStart = citationCodeUnitRange.start + unit.relativeCodeUnitStart;
    const sourceEnd = citationCodeUnitRange.start + unit.relativeCodeUnitEnd;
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
      chunkId: citation.chunk_id,
      parseAttempt: artifact.document.parseAttempt,
      revision: artifact.revision,
      source: { start: sourceStart, end: sourceEnd, text: unit.raw },
      rendered,
    });
  }
  return { spans };
};

const citationHasSourceRange = (citation: Citation): boolean =>
  citation.locatable === true &&
  Number.isSafeInteger(citation.start_at) &&
  Number.isSafeInteger(citation.end_at) &&
  citation.end_at > citation.start_at;

const parseAttemptOf = (result: KnowledgeRetrieveResult): number | undefined => {
  const attempt = result.parse_attempt;
  return Number.isSafeInteger(attempt) && (attempt as number) > 0 ? attempt : undefined;
};

/**
 * Identity of one located citation unit. A unit exists only with its exact source span, so the
 * fingerprint is revision-pinned evidence and no unlocated variant exists.
 */
const fingerprint = (unit: ProjectedUnit, span: CitationSpan): string =>
  hash([
    `citation-unit-v${semanticProjectionVersion}`,
    unit.kind,
    unit.text,
    span.documentId,
    span.sectionId,
    String(span.source.start),
    String(span.source.end),
    span.revision.markdownSha256,
    span.revision.imageManifestSha256 ?? "missing",
    String(span.revision.mappingSchemaVersion),
  ]);

/** A citation without a usable identity claim cannot be scoped or cited. */
const citationHasIdentity = (citation: Citation): boolean =>
  typeof citation.knowledge_id === "string" && citation.knowledge_id.trim() !== "";

const validateResultIdentities = (
  results: readonly KnowledgeRetrieveResult[],
  selected: ReadonlySet<string>,
): void => {
  for (const result of results) {
    if (!selected.has(result.knowledge_id)) throw new InvalidKnowledgeScopeError();
    const citations = Array.isArray(result.citations) ? result.citations : [];
    for (const citation of citations) {
      // A present identity that escapes the request scope is a contract violation; a citation
      // with no identity at all is dropped during adoption instead of failing the turn.
      if (!citationHasIdentity(citation)) continue;
      if (citation.knowledge_id !== result.knowledge_id || !selected.has(citation.knowledge_id))
        throw new InvalidKnowledgeScopeError();
    }
  }
};

/**
 * Advisory chunk identity check. It never changes a located span; failures only surface as
 * `invalid_chunk_count`. `parent_text` citations reference parent chunks, and whether the
 * upstream `/chunks/by-id` route serves parent chunk ids is not established, so a lookup failure
 * stays a warning rather than evidence of a bad citation.
 */
const checkChunks = async (
  projections: readonly CitationProjection[],
  service: WeKnoraService,
  signal?: AbortSignal,
): Promise<number> => {
  const unique = new Map<string, CitationProjection>();
  for (const projection of projections) {
    // parent_text citations are excluded: their identity is already locked by
    // the server's attach logic (parent.KnowledgeID == result.KnowledgeID) and
    // the client identity check, and upstream may not serve parent chunks by ID,
    // which would only inflate invalid_chunk_count with noise (FR-25 advisory).
    if (projection.citation.chunk_type === "parent_text") continue;
    const key = `${projection.citation.knowledge_id}:${projection.citation.chunk_id}`;
    if (!unique.has(key)) unique.set(key, projection);
  }
  let invalidChunkCount = 0;
  await Promise.all(
    [...unique.values()].map(async (projection) => {
      const { citation, result, rank, citationIndex } = projection;
      let failureKind: "load_failed" | "chunk_id_mismatch" | "knowledge_id_mismatch" | undefined;
      try {
        const chunk: Chunk = await (signal
          ? service.client.knowledge.getChunk(citation.chunk_id, { signal })
          : service.client.knowledge.getChunk(citation.chunk_id));
        if (chunk.id !== citation.chunk_id) failureKind = "chunk_id_mismatch";
        else if (chunk.knowledge_id !== citation.knowledge_id)
          failureKind = "knowledge_id_mismatch";
      } catch (error) {
        if (signal?.aborted) throw error;
        failureKind = "load_failed";
      }
      if (!failureKind) return;
      invalidChunkCount += 1;
      logger.warn("retrieval.citation_chunk_invalid", {
        result_id: result.id,
        rank,
        citation_index: citationIndex,
        chunk_id: citation.chunk_id,
        knowledge_id: citation.knowledge_id,
        failure_kind: failureKind,
      });
    }),
  );
  return invalidChunkCount;
};

/**
 * Whether `content` carries visible text that no citation of the same result accounts for.
 *
 * Citations never partition `content`. Content is covered when it is contained in one citation
 * text or when removing every citation text from it leaves nothing visible; partial coverage
 * keeps the whole `content` as one uncitable context instead of reconstructing a fragment.
 */
const hasUncoveredContent = (content: string, citationTexts: readonly string[]): boolean => {
  const visible = content.trim();
  if (!visible) return false;
  if (citationTexts.some((text) => text.includes(visible))) return false;
  let remaining = content;
  for (const text of citationTexts) {
    if (!text) continue;
    const index = remaining.indexOf(text);
    if (index < 0) continue;
    remaining = remaining.slice(0, index) + remaining.slice(index + text.length);
  }
  return Boolean(remaining.trim());
};

const loadResultArtifact = async (
  result: KnowledgeRetrieveResult,
  loadArtifact: (knowledgeId: string, attempt: number | undefined) => Promise<DocumentArtifact>,
  signal?: AbortSignal,
): Promise<{ artifact: DocumentArtifact } | { failure: CitationLocatorFailure }> => {
  if (result.artifact_available === false) return { failure: "artifact_unavailable" };
  let artifact: DocumentArtifact;
  try {
    artifact = await loadArtifact(result.knowledge_id, parseAttemptOf(result));
  } catch (error) {
    if (signal?.aborted) throw error;
    return { failure: "artifact_load_failed" };
  }
  const pinnedSha = result.artifact_sha256?.trim();
  if (pinnedSha && artifact.revision.markdownSha256 !== pinnedSha)
    return { failure: "artifact_revision_mismatch" };
  return { artifact };
};

/**
 * Adopt one retrieval result: citable citations become evidence projections, every other
 * citation text becomes uncitable context, and `content` is kept whenever no citation of the
 * result accounts for it.
 */
const adoptResult = async (
  result: KnowledgeRetrieveResult,
  rank: number,
  loadArtifact: (knowledgeId: string, attempt: number | undefined) => Promise<DocumentArtifact>,
  signal?: AbortSignal,
): Promise<AdoptedResult> => {
  const citations = Array.isArray(result.citations) ? result.citations : [];
  const uncitable: UncitableContext[] = [];
  const addUncitable = (text: string) => {
    if (text) uncitable.push({ resultId: result.id, rank, score: result.score, text });
  };
  const projections: CitationProjection[] = [];
  const usable: Citation[] = [];
  for (const [citationIndex, citation] of citations.entries()) {
    if (!citationHasIdentity(citation)) {
      // Never forward text that cannot be attributed to the requested knowledge scope.
      logger.warn("retrieval.citation_identity_missing", {
        result_id: result.id,
        rank,
        citation_index: citationIndex,
        chunk_id: citation.chunk_id,
      });
      continue;
    }
    usable.push(citation);
    if (!citationHasSourceRange(citation)) {
      addUncitable(citation.text);
      continue;
    }
    projections.push({
      result,
      rank,
      citation,
      citationIndex,
      units: projectCitationUnits(citation.text),
    });
  }
  const emptyCitationCount = projections.filter((projection) => !projection.units.length).length;

  const located: AdoptedResult["located"] = [];
  if (projections.length) {
    const loaded = await loadResultArtifact(result, loadArtifact, signal);
    if ("artifact" in loaded) {
      for (const projection of projections) {
        const location = locateCitation(projection, loaded.artifact);
        if (!location.failure) {
          if (location.spans.length) located.push({ projection, spans: location.spans });
          continue;
        }
        addUncitable(projection.citation.text);
        logger.warn("retrieval.citation_locator_failed", {
          result_id: result.id,
          rank,
          knowledge_id: result.knowledge_id,
          citation_index: projection.citationIndex,
          chunk_id: projection.citation.chunk_id,
          failure_kind: location.failure,
        });
      }
    } else {
      logger.warn("retrieval.result_artifact_unavailable", {
        result_id: result.id,
        rank,
        knowledge_id: result.knowledge_id,
        parse_attempt: parseAttemptOf(result),
        failure_kind: loaded.failure,
      });
      for (const projection of projections) addUncitable(projection.citation.text);
    }
  }

  const content = result.content ?? "";
  const hasCitations = usable.length > 0;
  if (!located.length)
    logger.warn(
      hasCitations
        ? "retrieval.result_has_no_supported_units"
        : "retrieval.result_citations_missing",
      {
        result_id: result.id,
        rank,
        knowledge_id: result.knowledge_id,
        content_chars: content.length,
      },
    );
  if (
    hasUncoveredContent(
      content,
      usable.map((item) => item.text),
    )
  ) {
    addUncitable(content);
    if (hasCitations)
      logger.warn("retrieval.result_content_residue", {
        result_id: result.id,
        rank,
        knowledge_id: result.knowledge_id,
        content_chars: content.length,
      });
  }
  return { result, rank, projections, located, uncitable, emptyCitationCount };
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
  validateResultIdentities(resultsInput, selected);
  const artifactCache = new Map<string, Promise<DocumentArtifact>>();
  const loadArtifact = (knowledgeId: string, attempt: number | undefined) => {
    const key = `${knowledgeId}:${attempt ?? "current"}`;
    let pending = artifactCache.get(key);
    if (!pending) {
      // Citation spans need source coordinates only; a missing image manifest must not fail them.
      pending = getDocumentArtifact(knowledgeId, service, signal, attempt, false);
      artifactCache.set(key, pending);
    }
    return pending;
  };

  const adopted = await Promise.all(
    resultsInput.map((result, index) => adoptResult(result, index + 1, loadArtifact, signal)),
  );
  const invalidChunkCount = await checkChunks(
    adopted.flatMap((item) => item.projections),
    service,
    signal,
  );
  const emptyCitationCount = adopted.reduce((count, item) => count + item.emptyCitationCount, 0);
  const uncitableContexts = adopted.flatMap((item) => item.uncitable);
  const unitsByFingerprint = new Map<string, CitationUnit>();
  const groupFingerprints = resultsInput.map(() => [] as string[]);
  for (const { located } of adopted) {
    for (const { projection, spans } of located) {
      const membership = {
        resultId: projection.result.id,
        rank: projection.rank,
        score: projection.result.score,
      };
      for (const [unitIndex, unit] of projection.units.entries()) {
        const span = spans[unitIndex];
        if (!span) continue;
        const value = fingerprint(unit, span);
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
  }

  const units = [...unitsByFingerprint.values()];
  units.forEach((unit, index) => {
    unit.modelId = index + 1;
  });
  const ids = new Map(units.map((unit) => [unit.fingerprint, unit.modelId]));
  const results = resultsInput.map((result, index) => ({
    resultId: result.id,
    rank: index + 1,
    score: result.score,
    unitIds: (groupFingerprints[index] ?? []).map((value) => ids.get(value) as number),
  }));
  const snapshots = resultsInput.map(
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
  return {
    units,
    results,
    uncitableContexts,
    snapshots,
    invalidChunkCount,
    emptyCitationCount,
  };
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
    const zeroUnitResultCount = context.results.filter(
      (result) => result.unitIds.length === 0,
    ).length;
    logger.info("retrieval.completed", {
      outcome: "citation_units_ready",
      query_chars: Array.from(query).length,
      attempt_count: attemptCount,
      result_count: context.results.length,
      citation_unit_count: context.units.length,
      zero_unit_result_count: zeroUnitResultCount,
      uncitable_context_count: context.uncitableContexts.length,
      invalid_chunk_count: context.invalidChunkCount,
      empty_citation_count: context.emptyCitationCount,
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
