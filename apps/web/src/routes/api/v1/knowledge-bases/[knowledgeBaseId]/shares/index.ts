import { mockActor } from "@/server/auth/mock-actor";
import { ShareService } from "@/server/knowledge-bases/share-service";
import { errorResponse, parseJson, shareSchema } from "@/server/validation";
export async function GET({
  params,
  request,
}: {
  params: { knowledgeBaseId: string };
  request: Request;
}): Promise<Response> {
  try {
    const shares = new ShareService().list(params.knowledgeBaseId, mockActor(request));
    return Response.json({ success: true, data: { shares, total: shares.length } });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST({
  params,
  request,
}: {
  params: { knowledgeBaseId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, shareSchema);
    return Response.json(
      {
        success: true,
        data: new ShareService().create(
          params.knowledgeBaseId,
          mockActor(request),
          input.organization_id,
          input.permission,
        ),
      },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
