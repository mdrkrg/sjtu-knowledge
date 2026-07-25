import { createHash } from "node:crypto";
import type { Chunk, KnowledgeRetrieveResult } from "@sjtu-knowledge/weknora-sdk";
import type {
  CitationSpan,
  CitationUnitKind,
  RetrievalResultMembership,
  SourceReferenceV2,
} from "@/shared/contracts";
import { type DocumentArtifact, getDocumentArtifact } from "../documents/catalog";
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
  snapshots: RawRetrievalSnapshot[];
}

interface ProjectedChar {
  value: string;
  rawStart: number;
  rawEnd: number;
}

interface ProjectedUnit {
  kind: CitationUnitKind;
  text: string;
  raw: string;
  rawStart: number;
  rawEnd: number;
}

interface CanonicalProjection {
  chunk: Chunk;
  artifact: DocumentArtifact;
  chars: ProjectedChar[];
}
interface AlignmentChar extends ProjectedChar {
  canonicalIndex: number;
}

interface CanonicalAlignment {
  chars: AlignmentChar[];
  text: string;
  textCursor: number;
  imageCursors: number[];
}

const semanticProjectionVersion = 2;
const imagePattern = /!\[([^\]]*)\]\(([^\s)]+)(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?\)/g;
const unsafeUrlPattern = /(?:https?:\/\/|\/api\/|\b(?:local|minio|s3|tos|oss|ks3|obs|cos):\/\/)/iu;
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

const visibleMarkdownChars = (raw: string, offset = 0): ProjectedChar[] => {
  const chars: ProjectedChar[] = [];
  const pushRange = (start: number, end: number) => {
    for (let index = start; index < end; index += 1)
      chars.push({ value: raw[index] ?? "", rawStart: offset + index, rawEnd: offset + index + 1 });
  };
  let cursor = 0;
  for (const match of raw.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) {
    const index = match.index ?? 0;
    pushRange(cursor, index);
    const labelStart = index + 1;
    pushRange(labelStart, labelStart + (match[1]?.length ?? 0));
    cursor = index + match[0].length;
  }
  pushRange(cursor, raw.length);
  return chars.filter((char, index, all) => {
    if (!/[#*_~`>|]/u.test(char.value)) return true;
    const previous = all[index - 1]?.value;
    const next = all[index + 1]?.value;
    return char.value === "|" && Boolean(previous && next && !/\s/u.test(previous + next));
  });
};
const normalizeProjectedChars = <T extends ProjectedChar>(chars: readonly T[]): T[] => {
  const normalized: T[] = [];
  for (const char of chars) {
    const previous = normalized.at(-1);
    if (/\s/u.test(char.value)) {
      if (!previous || /\s/u.test(previous.value)) continue;
      normalized.push({ ...char, value: " " });
      continue;
    }
    normalized.push(char);
  }
  while (normalized[0] && /\s/u.test(normalized[0].value)) normalized.shift();
  while (normalized.at(-1) && /\s/u.test(normalized.at(-1)?.value ?? "")) normalized.pop();
  return normalized;
};

const createCanonicalAlignment = (
  canonical: readonly CanonicalProjection[],
): CanonicalAlignment => {
  const raw: AlignmentChar[] = [];
  canonical.forEach((candidate, canonicalIndex) => {
    for (const char of candidate.chars) raw.push({ ...char, canonicalIndex });
  });
  const chars = normalizeProjectedChars(raw);
  return {
    chars,
    text: chars.map((char) => char.value).join(""),
    textCursor: 0,
    imageCursors: canonical.map(() => 0),
  };
};

const safeImageText = (raw: string, imageInfo: string): string => {
  const match = imagePattern.exec(raw);
  imagePattern.lastIndex = 0;
  const values: string[] = [];
  const add = (label: string, value: unknown) => {
    if (typeof value !== "string") return;
    const clean = value.replace(/\s+/g, " ").trim();
    if (!clean || unsafeUrlPattern.test(clean) || values.includes(`${label}: ${clean}`)) return;
    values.push(`${label}: ${clean}`);
  };
  add("alt", match?.[1]);
  add("title", match?.[3] ?? match?.[4] ?? match?.[5]);
  const path = match?.[2]?.split(/[/?#]/u).filter(Boolean).at(-1);
  add("filename", path && !unsafeUrlPattern.test(path) ? path : undefined);
  try {
    const parsed = JSON.parse(imageInfo) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      for (const key of ["description", "caption", "alt", "title", "filename", "name"])
        add(key, record[key]);
    }
  } catch {
    // Invalid provider metadata is intentionally ignored.
  }
  return `Image: ${values.join("; ") || "image without description"}${
    values.length ? "; image without description" : ""
  }.`;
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
    raw: raw.slice(first.rawStart, last.rawEnd),
    rawStart: first.rawStart,
    rawEnd: last.rawEnd,
  };
};

export function projectCitationUnits(content: string, imageInfo = ""): ProjectedUnit[] {
  const units: ProjectedUnit[] = [];
  const segmenter = new Intl.Segmenter(["zh-CN", "en"], { granularity: "sentence" });
  let cursor = 0;
  const projectText = (raw: string, offset: number) => {
    for (const lineMatch of raw.matchAll(/[^\r\n]+/g)) {
      const line = lineMatch[0];
      const lineOffset = offset + (lineMatch.index ?? 0);
      const chars = visibleMarkdownChars(line, lineOffset);
      const visible = chars.map((char) => char.value).join("");
      if (!visible.trim()) continue;
      const segments = [...segmenter.segment(visible)];
      let segmentIndex = 0;
      while (segmentIndex < segments.length) {
        const first = segments[segmentIndex];
        if (!first) {
          segmentIndex += 1;
          continue;
        }
        let endIndex = first.index + first.segment.length;
        while (
          /\b(?:Mr|Mrs|Ms|Dr|Prof)\.\s*$/u.test(visible.slice(first.index, endIndex)) &&
          segments[segmentIndex + 1]
        ) {
          segmentIndex += 1;
          const next = segments[segmentIndex];
          endIndex = (next?.index ?? endIndex) + (next?.segment.length ?? 0);
        }
        const sentenceChars = chars.slice(first.index, endIndex);
        const sentence = unitFromChars(
          sentenceTerminalPattern.test(visible.slice(first.index, endIndex)) &&
            !structureLinePattern.test(line.trimStart())
            ? "sentence"
            : "structure",
          sentenceChars,
          content,
        );
        if (sentence) units.push(sentence);
        segmentIndex += 1;
      }
    }
  };
  for (const match of content.matchAll(imagePattern)) {
    const start = match.index ?? 0;
    projectText(content.slice(cursor, start), cursor);
    units.push({
      kind: "image",
      text: safeImageText(match[0], imageInfo),
      raw: match[0],
      rawStart: start,
      rawEnd: start + match[0].length,
    });
    cursor = start + match[0].length;
  }
  projectText(content.slice(cursor), cursor);
  return units;
}

const mapCanonicalRange = (
  canonical: CanonicalProjection,
  rawStart: number,
  rawEnd: number,
): CitationSpan | LocatorFailure => {
  const { chunk, artifact } = canonical;
  const sourceStart = chunk.start_at + rawStart;
  const sourceEnd = chunk.start_at + rawEnd;
  if (
    chunk.start_at < 0 ||
    chunk.end_at <= chunk.start_at ||
    chunk.end_at > artifact.markdown.length
  )
    return "invalid_source_range";
  if (artifact.markdown.slice(chunk.start_at, chunk.end_at) !== chunk.content)
    return "source_text_mismatch";
  const mapping = artifact.sectionMappings.find(
    (candidate) => sourceStart >= candidate.sourceStart && sourceEnd <= candidate.sourceEnd,
  );
  if (!mapping) return "section_mapping_missing";
  const rendered = mapping.mapSourceRange(sourceStart, sourceEnd);
  if (!rendered) return "rendered_range_mapping_failed";
  const section = artifact.document.sections.find(
    (candidate) => candidate.id === mapping.sectionId,
  );
  if (!section || section.markdown.slice(rendered.start, rendered.end) !== rendered.text)
    return "rendered_text_mismatch";
  return {
    documentId: artifact.document.id,
    sectionId: mapping.sectionId,
    chunkId: chunk.id,
    ...(chunk.content_hash ? { chunkContentHash: chunk.content_hash } : {}),
    revision: artifact.revision,
    source: {
      start: sourceStart,
      end: sourceEnd,
      text: artifact.markdown.slice(sourceStart, sourceEnd),
    },
    rendered,
  };
};

const alignUnit = (
  unit: ProjectedUnit,
  canonical: readonly CanonicalProjection[],
  alignment: CanonicalAlignment,
): { spans: CitationSpan[]; failure?: LocatorFailure } => {
  if (unit.kind === "image") {
    for (const [canonicalIndex, candidate] of canonical.entries()) {
      const index = candidate.chunk.content.indexOf(
        unit.raw,
        alignment.imageCursors[canonicalIndex] ?? 0,
      );
      if (index < 0) continue;
      alignment.imageCursors[canonicalIndex] = index + unit.raw.length;
      const span = mapCanonicalRange(candidate, index, index + unit.raw.length);
      return typeof span === "string" ? { spans: [], failure: span } : { spans: [span] };
    }
    return { spans: [], failure: "exact_alignment_failed" };
  }
  const start = alignment.text.indexOf(unit.text, alignment.textCursor);
  if (start < 0) return { spans: [], failure: "exact_alignment_failed" };
  const matched = alignment.chars.slice(start, start + unit.text.length);
  if (matched.length !== unit.text.length) return { spans: [], failure: "exact_alignment_failed" };
  alignment.textCursor = start + unit.text.length;
  const ranges: Array<{ canonicalIndex: number; start: number; end: number }> = [];
  for (const char of matched) {
    const previous = ranges.at(-1);
    if (
      previous &&
      previous.canonicalIndex === char.canonicalIndex &&
      previous.end === char.rawStart
    )
      previous.end = char.rawEnd;
    else
      ranges.push({ canonicalIndex: char.canonicalIndex, start: char.rawStart, end: char.rawEnd });
  }
  const spans: CitationSpan[] = [];
  for (const range of ranges) {
    const candidate = canonical[range.canonicalIndex];
    if (!candidate) return { spans: [], failure: "exact_alignment_failed" };
    const span = mapCanonicalRange(candidate, range.start, range.end);
    if (typeof span === "string") return { spans: [], failure: span };
    spans.push(span);
  }
  return { spans };
};

const fingerprint = (
  unit: ProjectedUnit,
  spans: readonly CitationSpan[],
  result: KnowledgeRetrieveResult,
): string =>
  hash([
    `citation-unit-v${semanticProjectionVersion}`,
    unit.kind,
    unit.text,
    ...(spans.length
      ? spans.flatMap((span) => [
          span.documentId,
          span.sectionId,
          String(span.source.start),
          String(span.source.end),
          span.revision.markdownSha256,
          span.revision.imageManifestSha256 ?? "missing",
          String(span.revision.mappingSchemaVersion),
        ])
      : [result.knowledge_id, result.id]),
  ]);

const canonicalIds = (result: KnowledgeRetrieveResult): string[] => [
  ...new Set([result.id, ...(result.match_type === "direct_load" ? result.sub_chunk_id : [])]),
];

export function withoutRetrieval(query: string): RetrievalContext {
  logger.info("retrieval.completed", {
    outcome: "no_scope",
    query_chars: Array.from(query).length,
    result_count: 0,
    citation_unit_count: 0,
  });
  return { units: [], results: [], snapshots: [] };
}

export async function retrieve(
  query: string,
  service: WeKnoraService,
  requestedKnowledgeIds?: readonly string[],
  signal?: AbortSignal,
): Promise<RetrievalContext> {
  const startedAt = performance.now();
  let attemptCount = 0;
  try {
    const catalog = await service.listKnowledgeCatalog();
    const files = catalog.files.filter(
      (file) => file.parseStatus === "completed" && file.enableStatus === "enabled",
    );
    const availableIds = [...new Set(files.map((file) => file.id))];
    const available = new Set(availableIds);
    const knowledgeIds =
      requestedKnowledgeIds === undefined ? availableIds : [...new Set(requestedKnowledgeIds)];
    if (knowledgeIds.some((id) => !available.has(id))) throw new InvalidKnowledgeScopeError();
    if (!knowledgeIds.length) return withoutRetrieval(query);
    const selected = new Set(knowledgeIds);
    const baseIds = [
      ...new Set(files.filter((file) => selected.has(file.id)).map((file) => file.knowledgeBaseId)),
    ];
    const bases = new Map(catalog.knowledgeBases.map((base) => [base.id, base]));
    const modelIds = new Set(baseIds.map((id) => bases.get(id)?.summary_model_id?.trim() || ""));
    if (modelIds.size !== 1 || modelIds.has("")) throw new RetrievalConfigurationError();
    attemptCount = 1;
    const response = await (signal
      ? service.client.search.retrieve(
          { query, knowledge_ids: knowledgeIds, chat_model_id: [...modelIds][0] },
          { signal },
        )
      : service.client.search.retrieve({
          query,
          knowledge_ids: knowledgeIds,
          chat_model_id: [...modelIds][0],
        }));
    if (response.results.some((result) => !selected.has(result.knowledge_id)))
      throw new InvalidKnowledgeScopeError();

    const chunkCache = new Map<string, Promise<Chunk>>();
    const artifactCache = new Map<string, Promise<DocumentArtifact>>();
    const loadChunk = (id: string) => {
      let pending = chunkCache.get(id);
      if (!pending) {
        pending = signal
          ? service.client.knowledge.getChunk(id, { signal })
          : service.client.knowledge.getChunk(id);
        chunkCache.set(id, pending);
      }
      return pending;
    };
    const loadArtifact = (id: string) => {
      let pending = artifactCache.get(id);
      if (!pending) {
        pending = getDocumentArtifact(id, service, signal);
        artifactCache.set(id, pending);
      }
      return pending;
    };

    const unitsByFingerprint = new Map<string, CitationUnit>();
    const groupFingerprints: string[][] = [];
    const snapshots: RawRetrievalSnapshot[] = [];
    for (const [index, result] of response.results.entries()) {
      const rank = index + 1;
      const projected = projectCitationUnits(result.content, result.image_info);
      if (!projected.length)
        throw new RetrievalConfigurationError(`Retrieval result ${rank} has no semantic content`);
      let canonical: CanonicalProjection[] = [];
      let loadFailure: LocatorFailure | undefined;
      for (const chunkId of canonicalIds(result)) {
        let chunk: Chunk;
        try {
          chunk = await loadChunk(chunkId);
        } catch (error) {
          if (signal?.aborted) throw error;
          loadFailure = "chunk_load_failed";
          canonical = [];
          break;
        }
        if (
          chunk.id !== chunkId ||
          chunk.knowledge_id !== result.knowledge_id ||
          !selected.has(chunk.knowledge_id)
        )
          throw new InvalidKnowledgeScopeError();
        try {
          const artifact = await loadArtifact(chunk.knowledge_id);
          canonical.push({
            chunk,
            artifact,
            chars: visibleMarkdownChars(chunk.content),
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          loadFailure = "artifact_load_failed";
          canonical = [];
          break;
        }
      }
      const alignment = createCanonicalAlignment(canonical);
      const membership = { resultId: result.id, rank, score: result.score };
      const fingerprints: string[] = [];
      for (const unit of projected) {
        const aligned = loadFailure
          ? { spans: [] as CitationSpan[], failure: loadFailure }
          : alignUnit(unit, canonical, alignment);
        const value = fingerprint(unit, aligned.spans, result);
        let citation = unitsByFingerprint.get(value);
        if (!citation) {
          citation = {
            modelId: 0,
            fingerprint: value,
            kind: unit.kind,
            text: unit.text,
            rawSnapshot: unit.raw,
            memberships: [],
            spans: aligned.spans,
            ...(aligned.failure ? { locatorFailure: aligned.failure } : {}),
          };
          unitsByFingerprint.set(value, citation);
        }
        if (!citation.memberships.some((item) => item.resultId === result.id))
          citation.memberships.push(membership);
        fingerprints.push(value);
      }
      groupFingerprints.push([...new Set(fingerprints)]);
      snapshots.push({
        resultId: result.id,
        knowledgeId: result.knowledge_id,
        rank,
        score: result.score,
        matchType: result.match_type,
        subChunkIds: [...new Set(result.sub_chunk_id)],
        content: result.content,
        unitFingerprints: [...new Set(fingerprints)],
      });
    }
    const units = [...unitsByFingerprint.values()];
    units.forEach((unit, index) => {
      unit.modelId = index + 1;
    });
    const ids = new Map(units.map((unit) => [unit.fingerprint, unit.modelId]));
    const results = response.results.map((result, index) => ({
      resultId: result.id,
      rank: index + 1,
      score: result.score,
      unitIds: (groupFingerprints[index] ?? []).map((value) => ids.get(value) as number),
    }));
    if (results.some((result) => result.unitIds.length === 0))
      throw new RetrievalConfigurationError("Retrieval result has no citation units");
    logger.info("retrieval.completed", {
      outcome: "citation_units_ready",
      query_chars: Array.from(query).length,
      attempt_count: attemptCount,
      result_count: results.length,
      citation_unit_count: units.length,
      located_unit_count: units.filter((unit) => unit.spans.length > 0).length,
      snapshot_only_unit_count: units.filter((unit) => unit.spans.length === 0).length,
      duration_ms: performance.now() - startedAt,
    });
    return { units, results, snapshots };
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
