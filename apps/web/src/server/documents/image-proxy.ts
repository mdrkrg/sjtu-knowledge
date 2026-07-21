import type { WeKnoraService } from "../weknora/client";
import { requireWorkspaceDocument, resolveArtifactImages } from "./catalog";

const notFoundResponse = (): Response => new Response(null, { status: 404 });

export async function getDocumentImage(
  documentId: string,
  filePath: string,
  workspaceId: number | WeKnoraService,
  service?: WeKnoraService,
): Promise<Response> {
  const resolvedService = (
    typeof workspaceId === "number" ? service : workspaceId
  ) as WeKnoraService;
  const resolvedWorkspaceId =
    typeof workspaceId === "number" ? workspaceId : (resolvedService.workspaceId ?? 0);
  const knowledge = await requireWorkspaceDocument(
    documentId,
    resolvedWorkspaceId,
    resolvedService,
  );
  const manifest = resolvedService.client.knowledge
    .getArtifact(documentId, "image_manifest")
    .catch(() => undefined);
  const [artifact, imageManifest] = await Promise.all([
    resolvedService.client.knowledge.getArtifact(documentId, "markdown"),
    manifest,
  ]);
  if (
    artifact?.knowledge_id !== documentId ||
    typeof artifact?.content !== "string" ||
    imageManifest?.knowledge_id !== documentId ||
    typeof imageManifest.content !== "string"
  )
    return notFoundResponse();
  const images = resolveArtifactImages(artifact.content, imageManifest.content);
  if (![...images.values()].includes(filePath)) return notFoundResponse();
  let response: Response;
  try {
    response = await resolvedService.client.knowledgeBases.downloadFile(
      knowledge.knowledge_base_id,
      filePath,
    );
  } catch {
    return notFoundResponse();
  }
  const contentType = response.headers.get("Content-Type") ?? "";
  if (!response.ok || !contentType.startsWith("image/")) return notFoundResponse();
  const body = await response.arrayBuffer();
  if (!body.byteLength) return notFoundResponse();
  return new Response(body, {
    headers: { "Cache-Control": "private, max-age=300", "Content-Type": contentType },
  });
}
