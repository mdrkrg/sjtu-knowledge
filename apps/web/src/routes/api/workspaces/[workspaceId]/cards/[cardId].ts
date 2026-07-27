import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { CardNotFoundError, CardService } from "@/server/cards/service";
import { logger, runWithLogContext } from "@/server/logging";
import {
  errorResponse,
  parseJson,
  parseUuid,
  parseWorkspaceId,
  updateCardSchema,
} from "@/server/validation";

function itemErrorResponse(error: unknown): Response | undefined {
  if (error instanceof CardNotFoundError)
    return Response.json(
      {
        success: false,
        error: { code: "CARD_NOT_FOUND", message: error.message, retryable: false },
      },
      { status: 404 },
    );
  return undefined;
}

export async function PATCH({
  params,
  request,
}: {
  params: { workspaceId: string; cardId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const cardId = parseUuid(params.cardId);
    const input = await parseJson(request, updateCardSchema);
    return await runWithLogContext(
      { workspace_id: String(workspaceId), card_id: cardId },
      async () => {
        const startedAt = performance.now();
        const workspace = await getPrincipalWorkspaceService(principal, workspaceId);
        await workspace.requireWriteAccess();
        const card = new CardService().update(workspaceId, cardId, input.content);
        logger.info("card.updated", {
          content_chars: Array.from(input.content).length,
          duration_ms: performance.now() - startedAt,
        });
        return Response.json({ success: true, data: card });
      },
    );
  } catch (error) {
    return authErrorResponse(error) ?? itemErrorResponse(error) ?? errorResponse(error);
  }
}

export async function DELETE({
  params,
  request,
}: {
  params: { workspaceId: string; cardId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const cardId = parseUuid(params.cardId);
    return await runWithLogContext(
      { workspace_id: String(workspaceId), card_id: cardId },
      async () => {
        const startedAt = performance.now();
        const workspace = await getPrincipalWorkspaceService(principal, workspaceId);
        await workspace.requireWriteAccess();
        new CardService().delete(workspaceId, cardId);
        logger.info("card.deleted", { duration_ms: performance.now() - startedAt });
        return new Response(null, { status: 204 });
      },
    );
  } catch (error) {
    return authErrorResponse(error) ?? itemErrorResponse(error) ?? errorResponse(error);
  }
}
