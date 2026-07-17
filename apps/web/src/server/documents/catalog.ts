import type { DocumentResponse, DocumentSection } from "@/shared/contracts";
import { createWeKnoraService, type WeKnoraService } from "../weknora/client";

const headingPattern = /^(#{1,6})\s+(.+?)\s*$/gm;
const imagePattern = /!\[([^\]]*)\]\(([^\s)]+)(\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g;
const storageSchemePattern = /^(?:local|minio|s3|tos|oss|ks3|obs|cos):\/\//;
const relativeExportsPathPattern = /^[^/:?#\\]+\/exports\/[^/:?#\\]+$/;

interface ImageManifestEntry {
  serving_url: unknown;
  original_refs: unknown;
  mime_type: unknown;
  size: unknown;
}

const hasUnsafePathParts = (value: string): boolean =>
  !value ||
  value.includes("\\") ||
  value.includes("?") ||
  value.includes("#") ||
  value.split("/").some((part) => part === "." || part === "..");

const normalizeRelativePath = (value: string): string | undefined => {
  const normalized = value.replace(/^(?:\/|\.\/)+/, "");
  return normalized && !hasUnsafePathParts(normalized) ? normalized : undefined;
};

const normalizeServingPath = (value: unknown): string | undefined => {
  if (typeof value !== "string" || !value || hasUnsafePathParts(value)) return undefined;
  if (storageSchemePattern.test(value)) return value;
  const relative = normalizeRelativePath(value);
  return relative && relativeExportsPathPattern.test(relative) ? `local://${relative}` : undefined;
};

const normalizeImageAlias = (value: unknown): string | undefined => {
  if (typeof value !== "string" || !value || /^https?:\/\//i.test(value)) return undefined;
  if (storageSchemePattern.test(value)) return normalizeServingPath(value);
  return normalizeRelativePath(value);
};

const addImageAlias = (
  images: Map<string, string>,
  conflicts: Set<string>,
  alias: string,
  path: string,
) => {
  const current = images.get(alias);
  if (current && current !== path) {
    images.delete(alias);
    conflicts.add(alias);
  } else if (!conflicts.has(alias)) images.set(alias, path);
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
    const servingSource =
      typeof entry.serving_url === "string" && entry.serving_url ? entry.serving_url : key;
    const path = normalizeServingPath(servingSource);
    if (!path) continue;
    for (const alias of [
      key,
      entry.serving_url,
      ...(Array.isArray(entry.original_refs) ? entry.original_refs : []),
    ]) {
      const normalizedAlias = normalizeImageAlias(alias);
      if (normalizedAlias) addImageAlias(images, conflicts, normalizedAlias, path);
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

function rewriteArtifactImages(
  markdown: string,
  documentId: string,
  images: Map<string, string>,
): string {
  return markdown.replace(imagePattern, (_node, alt: string, destination: string, title = "") => {
    const servingPath = images.get(destination);
    if (!servingPath) return "";
    return `![${alt}](/api/documents/${encodeURIComponent(documentId)}/images?file_path=${encodeURIComponent(servingPath)}${title})`;
  });
}

function sectionsFromArtifact(
  documentId: string,
  markdown: string,
  images: Map<string, string>,
): DocumentSection[] {
  const headings = [...markdown.matchAll(headingPattern)];
  const boundaries = headings.length ? headings.map((match) => match.index ?? 0) : [0];
  const sections: DocumentSection[] = [];
  if (headings[0]?.index) {
    sections.push({
      id: `${documentId}-0`,
      heading: "",
      level: 0,
      markdown: rewriteArtifactImages(markdown.slice(0, headings[0].index), documentId, images),
    });
  }
  for (let index = 0; index < headings.length; index++) {
    const match = headings[index];
    const start = boundaries[index];
    const end = index + 1 < headings.length ? boundaries[index + 1] : markdown.length;
    sections.push({
      id: `${documentId}-${sections.length}`,
      heading: match[2],
      level: match[1].length,
      markdown: rewriteArtifactImages(markdown.slice(start, end), documentId, images),
    });
  }
  if (!headings.length && markdown)
    sections.push({
      id: `${documentId}-0`,
      heading: "",
      level: 0,
      markdown: rewriteArtifactImages(markdown, documentId, images),
    });
  return sections;
}

export interface DocumentArtifact {
  document: DocumentResponse;
  markdown: string;
}

export async function getDocumentArtifact(
  documentId: string,
  service: WeKnoraService = createWeKnoraService(),
  signal?: AbortSignal,
): Promise<DocumentArtifact> {
  const manifest = (
    signal
      ? service.client.knowledge.getArtifact(documentId, "image_manifest", { signal })
      : service.client.knowledge.getArtifact(documentId, "image_manifest")
  ).catch(() => undefined);
  const [knowledge, artifact, imageManifest] = await Promise.all([
    signal
      ? service.client.knowledge.get(documentId, { signal })
      : service.client.knowledge.get(documentId),
    signal
      ? service.client.knowledge.getArtifact(documentId, "markdown", { signal })
      : service.client.knowledge.getArtifact(documentId, "markdown"),
    manifest,
  ]);
  if (!artifact?.content || artifact.knowledge_id !== documentId)
    throw new Error(`Markdown artifact not found for document: ${documentId}`);
  const images =
    imageManifest?.knowledge_id === documentId && typeof imageManifest.content === "string"
      ? resolveArtifactImages(artifact.content, imageManifest.content)
      : new Map<string, string>();
  return {
    markdown: artifact.content,
    document: {
      id: knowledge.id,
      name: knowledge.title || knowledge.file_name || knowledge.id,
      sections: sectionsFromArtifact(documentId, artifact.content, images),
    },
  };
}

export async function getDocument(
  documentId: string,
  service: WeKnoraService = createWeKnoraService(),
): Promise<DocumentResponse> {
  return (await getDocumentArtifact(documentId, service)).document;
}
