import { mockActor } from "@/server/auth/mock-actor";
import { ShareService } from "@/server/knowledge-bases/share-service";
import { errorResponse, parseJson, shareSchema } from "@/server/validation";
export async function PUT({
  params,
  request,
}: {
  params: { knowledgeBaseId: string; shareId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, shareSchema);
    return Response.json({
      success: true,
      data: new ShareService().update(
        params.knowledgeBaseId,
        params.shareId,
        mockActor(request),
        input.organization_id,
        input.permission,
      ),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function DELETE({
  params,
  request,
}: {
  params: { knowledgeBaseId: string; shareId: string };
  request: Request;
}): Promise<Response> {
  try {
    new ShareService().delete(params.knowledgeBaseId, params.shareId, mockActor(request));
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
