import { SessionService } from "@/server/sessions/service";
import { createSessionSchema, errorResponse, parseJson } from "@/server/validation";
export async function GET(): Promise<Response> {
  return Response.json(new SessionService().list());
}
export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const input = await parseJson(request, createSessionSchema);
    return Response.json(new SessionService().create(input.title, input.workflow_id), {
      status: 201,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
