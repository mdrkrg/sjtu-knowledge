import { errorResponse } from "@/server/validation";
import { getWorkspaceDirectory } from "@/server/weknora/client";

export async function GET(): Promise<Response> {
  try {
    return Response.json(await getWorkspaceDirectory());
  } catch (error) {
    return errorResponse(error);
  }
}
