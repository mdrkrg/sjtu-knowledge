import { logger, runWithLogContext } from "@/server/logging";
import { SessionService } from "@/server/sessions/service";
import {
  createSessionSchema,
  errorResponse,
  parseJson,
  parseWorkspaceId,
} from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";
export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    await getWorkspaceService(workspaceId);
    return Response.json(new SessionService().list(workspaceId));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const input = await parseJson(request, createSessionSchema);
    const workspaceId = parseWorkspaceId(input.workspace_id);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      const startedAt = performance.now();
      await getWorkspaceService(workspaceId);
      const session = new SessionService().create(workspaceId, input.title, input.workflow_id);
      logger.info("session.created", {
        session_id: session.id,
        workflow_id: session.workflow_id,
        title_chars: Array.from(input.title).length,
        duration_ms: performance.now() - startedAt,
      });
      return Response.json(session, { status: 201 });
    });
  } catch (error) {
    return errorResponse(error);
  }
}
