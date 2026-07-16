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
    return Response.json({
      success: true,
      data: new OrganizationService().list(params.organizationId, mockActor(request)),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
