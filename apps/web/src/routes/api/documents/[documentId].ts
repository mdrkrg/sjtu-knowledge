import { getDocument } from "@/server/documents/catalog";
import { errorResponse } from "@/server/validation";
export async function GET({ params }: { params: { documentId: string } }): Promise<Response> {
  try {
    return Response.json(await getDocument(params.documentId));
  } catch (error) {
    return errorResponse(error);
  }
}
