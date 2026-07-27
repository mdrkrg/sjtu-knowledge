import type { WeKnoraService } from "../weknora/client";
import { requireWorkspaceDocument, resolveArtifactImages } from "./catalog";

const notFoundResponse = (): Response => new Response(null, { status: 404 });

export async function getDocumentImage(
  documentId: string,
  filePath: string,
  service: WeKnoraService,
  attempt?: number,
): Promise<Response> {
  const knowledge = await requireWorkspaceDocument(documentId, service);
  const options = attempt === undefined ? undefined : { attempt };
  const manifestRequest = service.client.knowledge.getArtifact(
    documentId,
    "image_manifest",
    options,
  );
  const manifest = attempt === undefined ? manifestRequest.catch(() => undefined) : manifestRequest;
  const [artifact, imageManifest] = await Promise.all([
    service.client.knowledge.getArtifact(documentId, "markdown", options),
    manifest,
  ]);
  if (
    artifact?.knowledge_id !== documentId ||
    typeof artifact?.content !== "string" ||
    imageManifest?.knowledge_id !== documentId ||
    typeof imageManifest.content !== "string" ||
    (attempt !== undefined &&
      (artifact.parse_attempt !== attempt || imageManifest.parse_attempt !== attempt))
  )
    return notFoundResponse();
  const images = resolveArtifactImages(artifact.content, imageManifest.content);
  if (![...images.values()].includes(filePath)) return notFoundResponse();
  let response: Response;
  try {
    response = await service.client.knowledgeBases.downloadFile(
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
