import { authorizeSession } from "@/server/sessions/access";
import { SessionService } from "@/server/sessions/service";
import { errorResponse, parseJson, parseUuid, updateSessionSchema } from "@/server/validation";

export async function GET({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    return Response.json(await authorizeSession(parseUuid(params.sessionId)));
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
    const sessionId = parseUuid(params.sessionId);
    await authorizeSession(sessionId);
    return Response.json(new SessionService().rename(sessionId, input.title));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function DELETE({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    const sessionId = parseUuid(params.sessionId);
    await authorizeSession(sessionId);
    new SessionService().delete(sessionId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
