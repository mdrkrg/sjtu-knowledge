import { errorResponse } from "@/server/validation";
import { createWeKnoraService } from "@/server/weknora/client";

const imageDestinationPattern = /!\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g;
const storagePathPattern = /^(?:local|minio|s3|tos|oss|ks3|obs|cos):\/\//;

function containsArtifactImage(markdown: string, filePath: string): boolean {
  return [...markdown.matchAll(imageDestinationPattern)].some(
    (match) => match[1] === filePath && storagePathPattern.test(filePath),
  );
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
    if (!filePath) return new Response(null, { status: 404 });
    const service = createWeKnoraService();
    const [knowledge, artifact] = await Promise.all([
      service.client.knowledge.get(params.documentId),
      service.client.knowledge.getArtifact(params.documentId, "markdown"),
    ]);
    if (
      artifact.knowledge_id !== params.documentId ||
      !containsArtifactImage(artifact.content, filePath) ||
      !process.env.WEKNORA_BASE_URL ||
      !process.env.WEKNORA_API_KEY
    )
      return new Response(null, { status: 404 });
    const response = await fetch(
      `${process.env.WEKNORA_BASE_URL.replace(/\/+$/, "")}/api/v1/knowledge-bases/${encodeURIComponent(knowledge.knowledge_base_id)}/files?file_path=${encodeURIComponent(filePath)}`,
      { headers: { "X-API-Key": process.env.WEKNORA_API_KEY } },
    );
    const contentType = response.headers.get("Content-Type") ?? "";
    if (!response.ok || !contentType.startsWith("image/"))
      return new Response(null, { status: 404 });
    const body = await response.arrayBuffer();
    if (!body.byteLength) return new Response(null, { status: 404 });
    return new Response(body, {
      headers: { "Cache-Control": "private, max-age=300", "Content-Type": contentType },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
