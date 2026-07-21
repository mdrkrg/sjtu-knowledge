import { getDocumentImage } from "@/server/documents/image-proxy";
import { errorResponse } from "@/server/validation";
import { getConfiguredWeKnoraService } from "@/server/weknora/client";

export { getDocumentImage } from "@/server/documents/image-proxy";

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
    const service = await getConfiguredWeKnoraService();
    return await getDocumentImage(params.documentId, filePath, service);
  } catch (error) {
    return errorResponse(error);
  }
}
