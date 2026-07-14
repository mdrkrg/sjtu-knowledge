import { SessionService } from "@/server/sessions/service";
import { errorResponse, parseJson, parseUuid, updateSessionSchema } from "@/server/validation";

const service = new SessionService();
export async function GET({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    return Response.json(service.get(parseUuid(params.sessionId)));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function PATCH({
  params,
  request,
}: {
  params: { sessionId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, updateSessionSchema);
    return Response.json(service.rename(parseUuid(params.sessionId), input.title));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function DELETE({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    service.delete(parseUuid(params.sessionId));
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
