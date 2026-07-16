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
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") ?? "10");
    return Response.json({
      success: true,
      data: new OrganizationService().search(
        params.organizationId,
        mockActor(request),
        url.searchParams.get("q") ?? "",
        limit,
      ),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
