import { mockActor } from "@/server/auth/mock-actor";
import { OrganizationService } from "@/server/organizations/service";
import { errorResponse, inviteSchema, parseJson } from "@/server/validation";
export async function POST({
  params,
  request,
}: {
  params: { organizationId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, inviteSchema);
    new OrganizationService().invite(
      params.organizationId,
      mockActor(request),
      input.user_id,
      input.role,
    );
    return Response.json({ success: true, message: "Member added successfully" }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
