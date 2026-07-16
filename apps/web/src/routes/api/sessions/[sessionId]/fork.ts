import { SessionService } from "@/server/sessions/service";
import { errorResponse, parseUuid } from "@/server/validation";

export async function POST({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    return Response.json(new SessionService().fork(parseUuid(params.sessionId)), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
