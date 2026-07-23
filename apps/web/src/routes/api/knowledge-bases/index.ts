import {
  createKnowledgeBaseSchema,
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
    return Response.json(await (await getWorkspaceService(workspaceId)).listKnowledgeBases());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    const input = await parseJson(request, createKnowledgeBaseSchema);
    return Response.json(
      await (await getWorkspaceService(workspaceId)).createKnowledgeBase(input),
      {
        status: 201,
      },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
