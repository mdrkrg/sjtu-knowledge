import type { DocumentResponse, DocumentSection } from "@/shared/contracts";
import type { WeKnoraService } from "../weknora/client";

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
function sectionsFromArtifact(
  documentId: string,
  workspaceId: number,
  markdown: string,
  images: Map<string, string>,
): DocumentSection[] {
  const rewrite = (value: string) =>
    value.replace(imagePattern, (_node, alt: string, destination: string, title = "") => {
      const path = images.get(destination);
      if (!path) return "";
      const query = new URLSearchParams({ file_path: path });
      if (workspaceId > 0) query.set("workspace_id", String(workspaceId));
      return `![${alt}](/api/documents/${encodeURIComponent(documentId)}/images?${query}${title})`;
    });
  const headings = [...markdown.matchAll(headingPattern)];
  if (!headings.length)
    return markdown
      ? [{ id: `${documentId}-0`, heading: "", level: 0, markdown: rewrite(markdown) }]
      : [];
  const sections: DocumentSection[] = [];
  if (headings[0].index)
    sections.push({
      id: `${documentId}-0`,
      heading: "",
      level: 0,
      markdown: rewrite(markdown.slice(0, headings[0].index)),
    });
  for (const [index, match] of headings.entries()) {
    const start = match.index ?? 0;
    const end = headings[index + 1]?.index ?? markdown.length;
    sections.push({
      id: `${documentId}-${sections.length}`,
      heading: match[2],
      level: match[1].length,
      markdown: rewrite(markdown.slice(start, end)),
    });
  }
  return sections;
}
export interface DocumentArtifact {
  document: DocumentResponse;
  markdown: string;
}
export async function requireWorkspaceDocument(
  documentId: string,
  workspaceId: number,
  service: WeKnoraService,
) {
  const knowledge = await service.client.knowledge.get(documentId);
  if (workspaceId === 0) return knowledge;
  const bases = await service.client.knowledgeBases.list();
  if (
    knowledge.tenant_id !== workspaceId ||
    !bases.some((base) => base.id === knowledge.knowledge_base_id && base.tenant_id === workspaceId)
  )
    throw new Error(`Document not found: ${documentId}`);
  return knowledge;
}
export async function getDocumentArtifact(
  documentId: string,
  workspaceId: number | WeKnoraService,
  service?: WeKnoraService | AbortSignal,
  signal?: AbortSignal,
): Promise<DocumentArtifact> {
  const resolvedService = (
    typeof workspaceId === "number" ? service : workspaceId
  ) as WeKnoraService;
  const resolvedWorkspaceId =
    typeof workspaceId === "number" ? workspaceId : (resolvedService.workspaceId ?? 0);
  const resolvedSignal = (typeof workspaceId === "number" ? signal : service) as
    | AbortSignal
    | undefined;
  const knowledge = await requireWorkspaceDocument(
    documentId,
    resolvedWorkspaceId,
    resolvedService,
  );
  const manifest = (
    resolvedSignal
      ? resolvedService.client.knowledge.getArtifact(documentId, "image_manifest", {
          signal: resolvedSignal,
        })
      : resolvedService.client.knowledge.getArtifact(documentId, "image_manifest")
  ).catch(() => undefined);
  const [artifact, imageManifest] = await Promise.all([
    resolvedSignal
      ? resolvedService.client.knowledge.getArtifact(documentId, "markdown", {
          signal: resolvedSignal,
        })
      : resolvedService.client.knowledge.getArtifact(documentId, "markdown"),
    manifest,
  ]);
  if (!artifact?.content || artifact.knowledge_id !== documentId)
    throw new Error(`Document not found: ${documentId}`);
  const images =
    imageManifest?.knowledge_id === documentId && typeof imageManifest.content === "string"
      ? resolveArtifactImages(artifact.content, imageManifest.content)
      : new Map<string, string>();
  return {
    markdown: artifact.content,
    document: {
      id: knowledge.id,
      name: knowledge.title || knowledge.file_name || knowledge.id,
      sections: sectionsFromArtifact(documentId, resolvedWorkspaceId, artifact.content, images),
    },
  };
}
export async function getDocument(
  documentId: string,
  workspaceId: number | WeKnoraService,
  service?: WeKnoraService,
): Promise<DocumentResponse> {
  const resolvedService = (
    typeof workspaceId === "number" ? service : workspaceId
  ) as WeKnoraService;
  const resolvedWorkspaceId =
    typeof workspaceId === "number" ? workspaceId : (resolvedService.workspaceId ?? 0);
  return (await getDocumentArtifact(documentId, resolvedWorkspaceId, resolvedService)).document;
}
