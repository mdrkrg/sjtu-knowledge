import { errorResponse } from "@/server/validation";
import { createWeKnoraService } from "@/server/weknora/client";

export async function GET(): Promise<Response> {
  try {
    return Response.json(await createWeKnoraService().listKnowledgeCatalog());
  } catch (error) {
    return errorResponse(error);
  }
}
