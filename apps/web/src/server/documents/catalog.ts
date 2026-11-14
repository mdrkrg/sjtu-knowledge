import { createHash } from "node:crypto";
import { appPath } from "@/lib/app-path";
import type { ArtifactRevision, DocumentResponse, DocumentSection } from "@/shared/contracts";
import type { WeKnoraService } from "../weknora/client";
import {
  firstCodeRange,
  type MarkdownCodeRanges,
  markdownCodeRanges,
  overlapsCode,
} from "./markdown-code";

const headingPattern = /^(#{1,6})\s+(.+?)\s*$/gm;
// `resource://` handles are WeKnora v0.9.0 artifact storage keys served by the same KB file route.
const storageSchemePattern = /^(?:local|minio|s3|tos|oss|ks3|obs|cos|resource):\/\//;
export const MAPPING_SCHEMA_VERSION = 4;
const artifactCacheTtlMs = 60_000;
const artifactCacheMaxEntries = 32;
const artifactCacheMaxBytes = 64 * 1024 * 1024;
const sectionResidentOverhead = 128;
const mappingResidentOverhead = 128;
const rewriteEditResidentOverhead = 64;
const maxUint32 = 0xffff_ffff;

interface SourceOffsetIndex {
  readonly runeLength: number;
  readonly byteLength: number;
  codeUnitAt(runeOffset: number): number | undefined;
  codeUnitRange(startRune: number, endRune: number): { start: number; end: number } | undefined;
}

const buildSourceOffsetIndex = (source: string): SourceOffsetIndex => {
  if (source.length > maxUint32) throw new Error("Markdown artifact exceeds Uint32 offsets");
  let runeLength = 0;
  for (const _codePoint of source) runeLength += 1;
  const boundaries = new Uint32Array(runeLength + 1);
  let runeOffset = 0;
  let codeUnitOffset = 0;
  for (const codePoint of source) {
    boundaries[runeOffset] = codeUnitOffset;
    runeOffset += 1;
    codeUnitOffset += codePoint.length;
  }
  boundaries[runeLength] = source.length;
  const codeUnitAt = (offset: number) =>
    Number.isSafeInteger(offset) && offset >= 0 && offset <= runeLength
      ? boundaries[offset]
      : undefined;
  return {
    runeLength,
    byteLength: boundaries.byteLength,
    codeUnitAt,
    codeUnitRange(startRune, endRune) {
      if (endRune <= startRune) return undefined;
      const start = codeUnitAt(startRune);
      const end = codeUnitAt(endRune);
      return start === undefined || end === undefined ? undefined : { start, end };
    },
  };
};

interface ArtifactProjection {
  markdown: string;
  retrievalImages: MarkdownCodeRanges["retrievalImages"];
  sections: DocumentSection[];
  sectionMappings: SectionMapping[];
  revision: ArtifactRevision;
  sourceOffsetIndex: SourceOffsetIndex;
  parseAttempt: number;
  residentBytes: number;
}

interface CompletedArtifactEntry {
  projection: ArtifactProjection;
  insertedAt: number;
}

const completedArtifacts = new Map<string, CompletedArtifactEntry>();
const inFlightArtifacts = new Map<string, Promise<ArtifactProjection>>();
let completedArtifactBytes = 0;
let residentBytesOverrideForTests: number | undefined;

const removeCompletedArtifact = (key: string) => {
  const entry = completedArtifacts.get(key);
  if (!entry) return;
  completedArtifactBytes -= entry.projection.residentBytes;
  completedArtifacts.delete(key);
};

const removeExpiredArtifacts = (now: number) => {
  for (const [key, entry] of completedArtifacts)
    if (now >= entry.insertedAt + artifactCacheTtlMs) removeCompletedArtifact(key);
};

const admitArtifact = (key: string, projection: ArtifactProjection, now: number) => {
  removeExpiredArtifacts(now);
  removeCompletedArtifact(key);
  if (projection.residentBytes > artifactCacheMaxBytes) return;
  completedArtifacts.set(key, { projection, insertedAt: now });
  completedArtifactBytes += projection.residentBytes;
  while (
    completedArtifacts.size > artifactCacheMaxEntries ||
    completedArtifactBytes > artifactCacheMaxBytes
  ) {
    const oldestKey = completedArtifacts.keys().next().value;
    if (oldestKey === undefined) break;
    removeCompletedArtifact(oldestKey);
  }
};

const cachedArtifact = (key: string, now: number): ArtifactProjection | undefined => {
  removeExpiredArtifacts(now);
  const entry = completedArtifacts.get(key);
  if (!entry) return undefined;
  completedArtifacts.delete(key);
  completedArtifacts.set(key, entry);
  return entry.projection;
};

const awaitWithSignal = <T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) return pending;
  if (signal.aborted)
    return Promise.reject(
      signal.reason ?? new DOMException("The operation was aborted", "AbortError"),
    );
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason ?? new DOMException("The operation was aborted", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
};

export function resetDocumentArtifactCacheForTests(residentBytesOverride?: number): void {
  completedArtifacts.clear();
  inFlightArtifacts.clear();
  completedArtifactBytes = 0;
  residentBytesOverrideForTests = residentBytesOverride;
}
const relativeExportsPathPattern = /^[^/:?#\\]+\/exports\/[^/:?#\\]+$/;
interface ImageManifestEntry {
  serving_url: unknown;
  original_refs: unknown;
  mime_type: unknown;
  size: unknown;
}
const hasUnsafePathParts = (value: string) =>
  !value ||
  value.includes("\\") ||
  value.includes("?") ||
  value.includes("#") ||
  value.split("/").some((part) => part === "." || part === "..");
const normalizeRelativePath = (value: string) => {
  const normalized = value.replace(/^(?:\/|\.\/)+/, "");
  return normalized && !hasUnsafePathParts(normalized) ? normalized : undefined;
};
const normalizeServingPath = (value: unknown) => {
  if (typeof value !== "string" || !value || hasUnsafePathParts(value)) return undefined;
  if (storageSchemePattern.test(value)) return value;
  const relative = normalizeRelativePath(value);
  return relative && relativeExportsPathPattern.test(relative) ? `local://${relative}` : undefined;
};
const normalizeImageAlias = (value: unknown) => {
  if (typeof value !== "string" || !value || /^https?:\/\//i.test(value)) return undefined;
  return storageSchemePattern.test(value)
    ? normalizeServingPath(value)
    : normalizeRelativePath(value);
};
export function resolveArtifactImages(
  markdown: string,
  manifestContent: string,
  parsed: MarkdownCodeRanges = markdownCodeRanges(markdown),
): Map<string, string> {
  const images = new Map<string, string>();
  const conflicts = new Set<string>();
  let manifest: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(manifestContent);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") return images;
    manifest = parsed as Record<string, unknown>;
  } catch {
    return images;
  }
  for (const [key, value] of Object.entries(manifest)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const entry = value as ImageManifestEntry;
    if (
      typeof entry.mime_type !== "string" ||
      !entry.mime_type.startsWith("image/") ||
      typeof entry.size !== "number" ||
      !Number.isFinite(entry.size) ||
      entry.size <= 0
    )
      continue;
    const path = normalizeServingPath(
      typeof entry.serving_url === "string" && entry.serving_url ? entry.serving_url : key,
    );
    if (!path) continue;
    for (const alias of [
      key,
      entry.serving_url,
      ...(Array.isArray(entry.original_refs) ? entry.original_refs : []),
    ]) {
      const normalized = normalizeImageAlias(alias);
      if (!normalized) continue;
      const current = images.get(normalized);
      if (current && current !== path) {
        images.delete(normalized);
        conflicts.add(normalized);
      } else if (!conflicts.has(normalized)) images.set(normalized, path);
    }
  }
  const resolved = new Map<string, string>();
  for (const image of parsed.images) {
    const destination = image.url;
    const alias = normalizeImageAlias(destination);
    const path = alias ? images.get(alias) : undefined;
    if (path) resolved.set(destination, path);
  }
  return resolved;
}
interface RewriteEdit {
  sourceStart: number;
  sourceEnd: number;
  replacement: string;
}
interface RewrittenSection {
  markdown: string;
  mapping: SectionMapping;
  residentBytes: number;
}
export interface MappedSourceRange {
  start: number;
  end: number;
  text: string;
}
export interface SectionMapping {
  sectionId: string;
  sourceStart: number;
  sourceEnd: number;
  mapSourceRange(start: number, end: number): MappedSourceRange | undefined;
}

const escapeImageText = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\r\n]+/g, " ");

const rewriteSection = (
  documentId: string,
  workspaceId: number,
  source: string,
  sourceStart: number,
  images: Map<string, string>,
  parsedImages: MarkdownCodeRanges["images"],
  attempt?: number,
): RewrittenSection => {
  const edits: RewriteEdit[] = [];
  for (
    let index = firstCodeRange(parsedImages, sourceStart);
    index < parsedImages.length;
    index++
  ) {
    const image = parsedImages[index];
    if (image.start >= sourceStart + source.length) break;
    if (image.start < sourceStart || image.end > sourceStart + source.length) continue;
    const path = images.get(image.url);
    const query = path ? new URLSearchParams({ file_path: path }) : undefined;
    if (query && workspaceId > 0) query.set("workspace_id", String(workspaceId));
    if (query && attempt !== undefined) query.set("attempt", String(attempt));
    edits.push({
      sourceStart: image.start,
      sourceEnd: image.end,
      replacement: query
        ? `![${escapeImageText(image.alt).replace(/[\\[\]]/g, "\\$&")}](${appPath(`/api/documents/${encodeURIComponent(documentId)}/images?${query}`)}${image.title === null ? "" : ` "${escapeImageText(image.title).replace(/[\\"]/g, "\\$&")}"`})`
        : "",
    });
  }
  let markdown = "";
  let cursor = 0;
  for (const edit of edits) {
    markdown += source.slice(cursor, edit.sourceStart - sourceStart) + edit.replacement;
    cursor = edit.sourceEnd - sourceStart;
  }
  markdown += source.slice(cursor);
  return {
    markdown,
    mapping: {
      sectionId: "",
      sourceStart,
      sourceEnd: sourceStart + source.length,
      mapSourceRange(start, end) {
        if (start < sourceStart || end > sourceStart + source.length || end <= start)
          return undefined;
        let delta = 0;
        let sourceCursor = start;
        let text = "";
        for (const edit of edits) {
          if (edit.sourceEnd <= start) {
            delta += edit.replacement.length - (edit.sourceEnd - edit.sourceStart);
            continue;
          }
          if (edit.sourceStart >= end) break;
          if (start > edit.sourceStart || end < edit.sourceEnd) return undefined;
          text +=
            source.slice(sourceCursor - sourceStart, edit.sourceStart - sourceStart) +
            edit.replacement;
          sourceCursor = edit.sourceEnd;
        }
        text += source.slice(sourceCursor - sourceStart, end - sourceStart);
        const renderedStart = start - sourceStart + delta;
        return { start: renderedStart, end: renderedStart + text.length, text };
      },
    },
    residentBytes:
      source.length * 2 +
      markdown.length * 2 +
      edits.reduce(
        (bytes, edit) => bytes + edit.replacement.length * 2 + rewriteEditResidentOverhead,
        0,
      ) +
      sectionResidentOverhead +
      mappingResidentOverhead,
  };
};

function sectionsFromArtifact(
  documentId: string,
  workspaceId: number,
  markdown: string,
  images: Map<string, string>,
  parsed: MarkdownCodeRanges,
  attempt?: number,
): { sections: DocumentSection[]; mappings: SectionMapping[]; residentBytes: number } {
  const sections: DocumentSection[] = [];
  const mappings: SectionMapping[] = [];
  let residentBytes = 0;
  const append = (heading: string, level: number, start: number, end: number) => {
    const id = `${documentId}-${sections.length}`;
    const rewritten = rewriteSection(
      documentId,
      workspaceId,
      markdown.slice(start, end),
      start,
      images,
      parsed.images,
      attempt,
    );
    rewritten.mapping.sectionId = id;
    sections.push({ id, heading, level, markdown: rewritten.markdown });
    mappings.push(rewritten.mapping);
    residentBytes += rewritten.residentBytes;
  };
  // Section boundaries and image rewrites must agree with citation projection.
  const headings = [...markdown.matchAll(headingPattern)].filter(
    (match) =>
      !overlapsCode(parsed.fences, match.index, match.index + match[0].length) &&
      !overlapsCode(parsed.images, match.index, match.index + match[0].length),
  );
  if (!headings.length) {
    if (markdown) append("", 0, 0, markdown.length);
    return { sections, mappings, residentBytes };
  }
  if (headings[0].index) append("", 0, 0, headings[0].index);
  for (const [index, match] of headings.entries())
    append(
      match[2],
      match[1].length,
      match.index ?? 0,
      headings[index + 1]?.index ?? markdown.length,
    );
  return { sections, mappings, residentBytes };
}
export interface DocumentArtifact {
  document: DocumentResponse;
  markdown: string;
  retrievalImages: readonly { start: number; end: number }[];
  sectionMappings: readonly SectionMapping[];
  revision: ArtifactRevision;
  sourceOffsetIndex: SourceOffsetIndex;
}
export async function requireWorkspaceDocument(documentId: string, service: WeKnoraService) {
  const knowledge = await service.client.knowledge.get(documentId);
  const bases = await service.client.knowledgeBases.list();
  if (
    knowledge.tenant_id !== service.workspaceId ||
    !bases.some(
      (base) => base.id === knowledge.knowledge_base_id && base.tenant_id === service.workspaceId,
    )
  )
    throw new Error(`Document not found: ${documentId}`);
  return knowledge;
}

const buildArtifactProjection = async (
  documentId: string,
  workspaceId: number,
  service: WeKnoraService,
  attempt?: number,
  requireImageManifest = false,
): Promise<ArtifactProjection> => {
  const getArtifact = (type: "markdown" | "image_manifest") =>
    attempt !== undefined
      ? service.client.knowledge.getArtifact(documentId, type, { attempt })
      : service.client.knowledge.getArtifact(documentId, type);
  const manifest = requireImageManifest
    ? getArtifact("image_manifest")
    : getArtifact("image_manifest").catch(() => undefined);
  const [artifact, imageManifest] = await Promise.all([getArtifact("markdown"), manifest]);
  if (!artifact?.content || artifact.knowledge_id !== documentId)
    throw new Error(`Document not found: ${documentId}`);
  if (attempt !== undefined && artifact.parse_attempt !== attempt)
    throw new Error("Invalid markdown artifact attempt");
  if (
    attempt !== undefined &&
    imageManifest !== undefined &&
    (imageManifest.knowledge_id !== documentId ||
      imageManifest.parse_attempt !== attempt ||
      typeof imageManifest.content !== "string")
  )
    throw new Error("Invalid image manifest artifact attempt");
  const parsed = markdownCodeRanges(artifact.content);
  const images =
    imageManifest?.knowledge_id === documentId && typeof imageManifest.content === "string"
      ? resolveArtifactImages(artifact.content, imageManifest.content, parsed)
      : new Map<string, string>();
  const built = sectionsFromArtifact(
    documentId,
    workspaceId,
    artifact.content,
    images,
    parsed,
    attempt,
  );
  const revision: ArtifactRevision = {
    markdownSha256: artifact.sha256 || createHash("sha256").update(artifact.content).digest("hex"),
    imageManifestSha256:
      imageManifest?.knowledge_id === documentId
        ? imageManifest.sha256 || createHash("sha256").update(imageManifest.content).digest("hex")
        : null,
    mappingSchemaVersion: MAPPING_SCHEMA_VERSION,
  };
  const sourceOffsetIndex = buildSourceOffsetIndex(artifact.content);
  const revisionBytes =
    (revision.markdownSha256.length + (revision.imageManifestSha256?.length ?? 0)) * 2;
  return {
    markdown: artifact.content,
    retrievalImages: parsed.retrievalImages,
    sections: built.sections,
    sectionMappings: built.mappings,
    revision,
    sourceOffsetIndex,
    parseAttempt: artifact.parse_attempt,
    residentBytes:
      residentBytesOverrideForTests ??
      artifact.content.length * 2 +
        built.residentBytes +
        parsed.retrievalImages.length * 32 +
        sourceOffsetIndex.byteLength +
        revisionBytes,
  };
};

export async function getDocumentArtifact(
  documentId: string,
  service: WeKnoraService,
  signal?: AbortSignal,
  attempt?: number,
  /**
   * Explicit attempt reads pin the image manifest to that attempt by default, because a mixed
   * manifest would serve images from another revision. Callers that only need source text
   * coordinates (retrieval citations) pass `false` so a missing manifest cannot fail the read.
   */
  requireImageManifest = attempt !== undefined,
): Promise<DocumentArtifact> {
  const knowledge = await requireWorkspaceDocument(documentId, service);
  if (signal?.aborted)
    throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
  const resolvedAttempt = attempt ?? knowledge.current_attempt;
  const key = `${service.workspaceId}:${documentId}:${resolvedAttempt ?? "current"}:${
    requireImageManifest ? "manifest" : "text"
  }`;
  let projection = cachedArtifact(key, Date.now());
  if (!projection) {
    let pending = inFlightArtifacts.get(key);
    if (!pending) {
      pending = buildArtifactProjection(
        documentId,
        service.workspaceId,
        service,
        resolvedAttempt,
        requireImageManifest,
      );
      inFlightArtifacts.set(key, pending);
      pending.then(
        (value) => {
          if (inFlightArtifacts.get(key) === pending) inFlightArtifacts.delete(key);
          admitArtifact(key, value, Date.now());
        },
        () => {
          if (inFlightArtifacts.get(key) === pending) inFlightArtifacts.delete(key);
        },
      );
    }
    projection = await awaitWithSignal(pending, signal);
  }
  return {
    markdown: projection.markdown,
    retrievalImages: projection.retrievalImages,
    sectionMappings: projection.sectionMappings,
    revision: projection.revision,
    sourceOffsetIndex: projection.sourceOffsetIndex,
    document: {
      id: knowledge.id,
      name: knowledge.title || knowledge.file_name || knowledge.id,
      parseAttempt: projection.parseAttempt,
      revision: projection.revision,
      sections: projection.sections,
    },
  };
}

export async function downloadDocument(
  documentId: string,
  service: WeKnoraService,
): Promise<Response> {
  await requireWorkspaceDocument(documentId, service);
  return service.client.knowledge.download(documentId);
}

export async function getDocument(
  documentId: string,
  service: WeKnoraService,
  attempt?: number,
): Promise<DocumentResponse> {
  return (await getDocumentArtifact(documentId, service, undefined, attempt)).document;
}
