import { resolveArtifactImages } from "@/server/documents/catalog";
import { errorResponse } from "@/server/validation";
import { createWeKnoraService, type WeKnoraService } from "@/server/weknora/client";

const notFoundResponse = (): Response => new Response(null, { status: 404 });

export async function getDocumentImage(
  documentId: string,
  filePath: string,
  service: WeKnoraService,
  fetcher: typeof fetch = fetch,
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
    typeof imageManifest.content !== "string" ||
    !process.env.WEKNORA_BASE_URL ||
    !process.env.WEKNORA_API_KEY
  )
    return notFoundResponse();
  const images = resolveArtifactImages(artifact.content, imageManifest.content);
  if (![...images.values()].includes(filePath)) return notFoundResponse();
  const response = await fetcher(
    `${process.env.WEKNORA_BASE_URL.replace(/\/+$/, "")}/api/v1/knowledge-bases/${encodeURIComponent(knowledge.knowledge_base_id)}/files?file_path=${encodeURIComponent(filePath)}`,
    { headers: { "X-API-Key": process.env.WEKNORA_API_KEY } },
  );
  const contentType = response.headers.get("Content-Type") ?? "";
  if (!response.ok || !contentType.startsWith("image/")) return notFoundResponse();
  const body = await response.arrayBuffer();
  if (!body.byteLength) return notFoundResponse();
  return new Response(body, {
    headers: { "Cache-Control": "private, max-age=300", "Content-Type": contentType },
  });
}

export async function GET({
  params,
  request,
}: {
  params: { documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    const filePath = new URL(request.url).searchParams.get("file_path");
    if (!filePath) return notFoundResponse();
    return await getDocumentImage(params.documentId, filePath, createWeKnoraService());
  } catch (error) {
    return errorResponse(error);
  }
}
