import { getDocument } from "@/server/documents/catalog";
import { errorResponse } from "@/server/validation";
import { getConfiguredWeKnoraService } from "@/server/weknora/client";

export async function GET({
  params,
}: {
  params: { documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    const service = await getConfiguredWeKnoraService();
    return Response.json(await getDocument(params.documentId, service));
  } catch (error) {
    return errorResponse(error);
  }
}
