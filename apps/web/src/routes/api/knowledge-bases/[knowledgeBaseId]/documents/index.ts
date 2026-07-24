import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { createOperationId, errorFields, logger, runWithLogContext } from "@/server/logging";
import { errorResponse, parseWorkspaceId, ValidationError } from "@/server/validation";
import { getWorkspaceServiceForPrincipal } from "@/server/weknora/client";

export async function POST({
  params,
  request,
}: {
  params: { knowledgeBaseId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    if (!params.knowledgeBaseId.trim()) throw new ValidationError("Invalid knowledge base ID");
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ValidationError("Invalid multipart form data");
    }
    const files = form.getAll("file");
    const file = files[0];
    if (files.length !== 1 || typeof file === "string")
      throw new ValidationError("Provide exactly one file");
    const operationId = createOperationId();
    return await runWithLogContext(
      {
        operation_id: operationId,
        workspace_id: String(workspaceId),
        knowledge_base_id: params.knowledgeBaseId,
      },
      async () => {
        const startedAt = performance.now();
        const extension = file.name.includes(".")
          ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase()
          : "";
        try {
          const service = await getWorkspaceServiceForPrincipal(principal, workspaceId);
          const result = await service.uploadKnowledgeFile(params.knowledgeBaseId, file as File);
          logger.info("document.upload.completed", {
            document_id: result.id,
            size_bytes: file.size,
            mime_type: file.type || "application/octet-stream",
            extension,
            parse_status: result.parseStatus,
            enable_status: result.enableStatus,
            duration_ms: performance.now() - startedAt,
          });
          return Response.json({ success: true, data: result }, { status: 201 });
        } catch (error) {
          logger.error("document.upload.failed", {
            ...errorFields(error, "document_upload_failed", true),
            size_bytes: file.size,
            mime_type: file.type || "application/octet-stream",
            extension,
            duration_ms: performance.now() - startedAt,
          });
          throw error;
        }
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
    return errorResponse(error);
  }
}
