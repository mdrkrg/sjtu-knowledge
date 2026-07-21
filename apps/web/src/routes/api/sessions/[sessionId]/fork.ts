import { authorizeSession } from "@/server/sessions/access";
import { SessionService } from "@/server/sessions/service";
import { errorResponse, parseUuid } from "@/server/validation";

export async function POST({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    const sessionId = parseUuid(params.sessionId);
    await authorizeSession(sessionId);
    return Response.json(new SessionService().fork(sessionId), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
