import { mockActor } from "@/server/auth/mock-actor";
import { OrganizationService } from "@/server/organizations/service";
import { errorResponse, memberRoleSchema, parseJson } from "@/server/validation";
export async function PUT({
  params,
  request,
}: {
  params: { organizationId: string; userId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, memberRoleSchema);
    new OrganizationService().update(
      params.organizationId,
      mockActor(request),
      params.userId,
      input.role,
    );
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function DELETE({
  params,
  request,
}: {
  params: { organizationId: string; userId: string };
  request: Request;
}): Promise<Response> {
  try {
    new OrganizationService().remove(params.organizationId, mockActor(request), params.userId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
