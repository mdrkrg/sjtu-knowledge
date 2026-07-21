import type { WeKnoraService } from "../weknora/client";
import { resolveArtifactImages } from "./catalog";

const notFoundResponse = (): Response => new Response(null, { status: 404 });

export async function getDocumentImage(
  documentId: string,
  filePath: string,
  service: WeKnoraService,
): Promise<Response> {
  const manifest = service.client.knowledge
    .getArtifact(documentId, "image_manifest")
    .catch(() => undefined);
  const [knowledge, artifact, imageManifest] = await Promise.all([
    service.client.knowledge.get(documentId),
    service.client.knowledge.getArtifact(documentId, "markdown"),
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
