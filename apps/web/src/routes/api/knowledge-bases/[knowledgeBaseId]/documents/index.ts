import { errorResponse, parseWorkspaceId, ValidationError } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";

export async function POST({
  params,
  request,
}: {
  params: { knowledgeBaseId: string };
  request: Request;
}): Promise<Response> {
  try {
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
    const service = await getWorkspaceService(workspaceId);
    return Response.json(await service.uploadKnowledgeFile(params.knowledgeBaseId, file as File), {
      status: 201,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
