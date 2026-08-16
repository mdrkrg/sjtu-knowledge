import { z } from "zod";
import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { logger, runWithLogContext } from "@/server/logging";
import { SessionService } from "@/server/sessions/service";
import {
  errorResponse,
  parseJson,
  parseWorkspaceId,
  workspaceIdTextSchema,
} from "@/server/validation";

const bootstrapSchema = z.object({ workspace_id: workspaceIdTextSchema }).strict();

export async function PUT({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const input = await parseJson(request, bootstrapSchema);
    const workspaceId = parseWorkspaceId(input.workspace_id);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      await getPrincipalWorkspaceService(principal, workspaceId);
      const result = await new SessionService().bootstrap(workspaceId, principal.userId);
      logger.info("session.bootstrapped", {
        session_id: result.session.id,
        created: result.created,
      });
      return Response.json({ success: true, data: result });
    });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
