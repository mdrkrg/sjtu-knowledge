import { errorResponse } from "@/server/validation";
import { getConfiguredWeKnoraService } from "@/server/weknora/client";

export async function GET(): Promise<Response> {
  try {
    const service = await getConfiguredWeKnoraService();
    return Response.json(await service.listKnowledgeCatalog());
  } catch (error) {
    return errorResponse(error);
  }
}
