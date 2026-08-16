import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { CardNotFoundError, CardService, CardSourceUnavailableError } from "@/server/cards/service";
import { errorResponse, parseUuid, parseWorkspaceId } from "@/server/validation";

function sourceErrorResponse(error: unknown): Response | undefined {
  if (error instanceof CardNotFoundError)
    return Response.json(
      {
        success: false,
        error: { code: "CARD_NOT_FOUND", message: error.message, retryable: false },
      },
      { status: 404 },
    );
  if (error instanceof CardSourceUnavailableError)
    return Response.json(
      {
        success: false,
        error: {
          code: "CARD_SOURCE_UNAVAILABLE",
          message: error.message,
          retryable: false,
        },
      },
      { status: 404 },
    );
  return undefined;
}

export async function GET({
  params,
  request,
}: {
  params: { workspaceId: string; cardId: string };
  request: Request;
}): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const cardId = parseUuid(params.cardId);
    await getPrincipalWorkspaceService(principal, workspaceId);
    const source = await new CardService().source(workspaceId, cardId, principal.userId);
    return Response.json({ success: true, data: source });
  } catch (error) {
    return authErrorResponse(error) ?? sourceErrorResponse(error) ?? errorResponse(error);
  }
}
