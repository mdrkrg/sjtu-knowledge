import {
  errorResponse,
  parseJson,
  parseWorkspaceId,
  updateKnowledgeBaseSchema,
  ValidationError,
} from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";

const pathId = (value: string): string => {
  if (!value) throw new ValidationError("Invalid knowledge base ID");
  return value;
};
const serviceFor = async (request: Request) => {
  const workspaceId = parseWorkspaceId(new URL(request.url).searchParams.get("workspace_id") ?? "");
  return getWorkspaceService(workspaceId);
};

export async function GET({
  request,
  params,
}: {
  request: Request;
  params: { knowledgeBaseId: string };
}) {
  try {
    const id = pathId(params.knowledgeBaseId);
    return Response.json(await (await serviceFor(request)).getKnowledgeBase(id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT({
  request,
  params,
}: {
  request: Request;
  params: { knowledgeBaseId: string };
}) {
  try {
    const id = pathId(params.knowledgeBaseId);
    const input = await parseJson(request, updateKnowledgeBaseSchema);
    return Response.json(await (await serviceFor(request)).updateKnowledgeBase(id, input));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE({
  request,
  params,
}: {
  request: Request;
  params: { knowledgeBaseId: string };
}) {
  try {
    const id = pathId(params.knowledgeBaseId);
    await (await serviceFor(request)).deleteKnowledgeBase(id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
