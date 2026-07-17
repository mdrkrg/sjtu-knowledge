import { mockActor } from "@/server/auth/mock-actor";
import { OrganizationService } from "@/server/organizations/service";
import { errorResponse } from "@/server/validation";
export async function GET({
  params,
  request,
}: {
  params: { organizationId: string };
  request: Request;
}): Promise<Response> {
  try {
    const members = new OrganizationService().list(params.organizationId, mockActor(request));
    return Response.json({ success: true, data: { members, total: members.length } });
  } catch (error) {
    return errorResponse(error);
  }
}
