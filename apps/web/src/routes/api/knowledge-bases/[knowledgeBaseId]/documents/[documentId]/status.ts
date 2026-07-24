import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { logger, runWithLogContext } from "@/server/logging";
import { errorResponse, parseWorkspaceId, ValidationError } from "@/server/validation";
import { getWorkspaceServiceForPrincipal } from "@/server/weknora/client";

export async function GET({
  params,
  request,
}: {
  params: { knowledgeBaseId: string; documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    if (!params.knowledgeBaseId.trim()) throw new ValidationError("Invalid knowledge base ID");
    if (!params.documentId.trim()) throw new ValidationError("Invalid document ID");
    return await runWithLogContext(
      {
        workspace_id: String(workspaceId),
        knowledge_base_id: params.knowledgeBaseId,
        document_id: params.documentId,
      },
      async () => {
        const startedAt = performance.now();
        const service = await getWorkspaceServiceForPrincipal(principal, workspaceId);
        const status = await service.getKnowledgeFileStatus(
          params.knowledgeBaseId,
          params.documentId,
        );
        logger[status.parseStatus === "failed" ? "warn" : "info"](
          "document.parsing.status_observed",
          {
            parse_status: status.parseStatus,
            enable_status: status.enableStatus,
            current_attempt: status.currentAttempt,
            current_stage: status.currentStage,
            duration_ms: performance.now() - startedAt,
          },
        );
        return Response.json({ success: true, data: status });
      },
    );
  } catch (error) {
    const authResponse = authErrorResponse(error);
    if (authResponse) return authResponse;
    if (error instanceof Error && error.message.startsWith("Workspace not found:"))
      return Response.json(
        {
          success: false,
          error: { code: "WORKSPACE_NOT_FOUND", message: error.message, retryable: false },
        },
        { status: 404 },
      );
    if (error instanceof Error && error.message.startsWith("Knowledge base not found:"))
      return Response.json(
        {
          success: false,
          error: {
            code: "KNOWLEDGE_BASE_NOT_FOUND",
            message: error.message,
            retryable: false,
          },
        },
        { status: 404 },
      );
    if (error instanceof Error && error.message.startsWith("Document not found:"))
      return Response.json(
        {
          success: false,
          error: { code: "DOCUMENT_NOT_FOUND", message: error.message, retryable: false },
        },
        { status: 404 },
      );
    return errorResponse(error);
  }
}
