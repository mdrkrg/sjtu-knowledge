import { createHash } from "node:crypto";
import type { ArtifactRevision, DocumentResponse, DocumentSection } from "@/shared/contracts";
import type { WeKnoraService } from "../weknora/client";

const headingPattern = /^(#{1,6})\s+(.+?)\s*$/gm;
const imagePattern = /!\[([^\]]*)\]\(([^\s)]+)(\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g;
const exactImagePattern = new RegExp(`^(?:${imagePattern.source})$`);
const storageSchemePattern = /^(?:local|minio|s3|tos|oss|ks3|obs|cos):\/\//;
export const MAPPING_SCHEMA_VERSION = 2;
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
  for (const match of markdown.matchAll(imagePattern)) {
    const destination = match[2];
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

export const isExactMarkdownImage = (value: string): boolean => exactImagePattern.test(value);

const rewriteSection = (
  documentId: string,
  workspaceId: number,
  source: string,
  sourceStart: number,
  images: Map<string, string>,
  attempt?: number,
): { markdown: string; mapping: SectionMapping } => {
  const edits: RewriteEdit[] = [];
  for (const match of source.matchAll(imagePattern)) {
    const path = images.get(match[2]);
    const query = path ? new URLSearchParams({ file_path: path }) : undefined;
    if (query && workspaceId > 0) query.set("workspace_id", String(workspaceId));
    if (query && attempt !== undefined) query.set("attempt", String(attempt));
    edits.push({
      sourceStart: sourceStart + (match.index ?? 0),
      sourceEnd: sourceStart + (match.index ?? 0) + match[0].length,
      replacement: query
        ? `![${match[1]}](/api/documents/${encodeURIComponent(documentId)}/images?${query}${match[3] ?? ""})`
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
  };
};

function sectionsFromArtifact(
  documentId: string,
  workspaceId: number,
  markdown: string,
  images: Map<string, string>,
  attempt?: number,
): { sections: DocumentSection[]; mappings: SectionMapping[] } {
  const sections: DocumentSection[] = [];
  const mappings: SectionMapping[] = [];
  const append = (heading: string, level: number, start: number, end: number) => {
    const id = `${documentId}-${sections.length}`;
    const rewritten = rewriteSection(
      documentId,
      workspaceId,
      markdown.slice(start, end),
      start,
      images,
      attempt,
    );
    rewritten.mapping.sectionId = id;
    sections.push({ id, heading, level, markdown: rewritten.markdown });
    mappings.push(rewritten.mapping);
  };
  const headings = [...markdown.matchAll(headingPattern)];
  if (!headings.length) {
    if (markdown) append("", 0, 0, markdown.length);
    return { sections, mappings };
  }
  if (headings[0].index) append("", 0, 0, headings[0].index);
  for (const [index, match] of headings.entries())
    append(
      match[2],
      match[1].length,
      match.index ?? 0,
      headings[index + 1]?.index ?? markdown.length,
    );
  return { sections, mappings };
}
export interface DocumentArtifact {
  document: DocumentResponse;
  markdown: string;
  sectionMappings: readonly SectionMapping[];
  revision: ArtifactRevision;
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

export async function getDocumentArtifact(
  documentId: string,
  service: WeKnoraService,
  signal?: AbortSignal,
  attempt?: number,
): Promise<DocumentArtifact> {
  const knowledge = await requireWorkspaceDocument(documentId, service);
  const getArtifact = (type: "markdown" | "image_manifest") =>
    attempt !== undefined
      ? service.client.knowledge.getArtifact(documentId, type, {
          ...(signal ? { signal } : {}),
          attempt,
        })
      : signal
        ? service.client.knowledge.getArtifact(documentId, type, { signal })
        : service.client.knowledge.getArtifact(documentId, type);
  const manifest = attempt
    ? getArtifact("image_manifest")
    : getArtifact("image_manifest").catch((error: unknown) => {
        if (signal?.aborted) throw error;
        return undefined;
      });
  const [artifact, imageManifest] = await Promise.all([getArtifact("markdown"), manifest]);
  if (!artifact?.content || artifact.knowledge_id !== documentId)
    throw new Error(`Document not found: ${documentId}`);
  if (attempt !== undefined && artifact.parse_attempt !== attempt)
    throw new Error("Invalid markdown artifact attempt");
  if (
    attempt !== undefined &&
    (imageManifest?.knowledge_id !== documentId ||
      imageManifest.parse_attempt !== attempt ||
      typeof imageManifest.content !== "string")
  )
    throw new Error("Invalid image manifest artifact attempt");
  const images =
    imageManifest?.knowledge_id === documentId && typeof imageManifest.content === "string"
      ? resolveArtifactImages(artifact.content, imageManifest.content)
      : new Map<string, string>();
  const sections = sectionsFromArtifact(
    documentId,
    service.workspaceId,
    artifact.content,
    images,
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
  return {
    markdown: artifact.content,
    sectionMappings: sections.mappings,
    revision,
    document: {
      id: knowledge.id,
      name: knowledge.title || knowledge.file_name || knowledge.id,
      parseAttempt: artifact.parse_attempt,
      revision,
      sections: sections.sections,
    },
  };
}

export async function getDocument(
  documentId: string,
  service: WeKnoraService,
  attempt?: number,
): Promise<DocumentResponse> {
  return (await getDocumentArtifact(documentId, service, undefined, attempt)).document;
}
