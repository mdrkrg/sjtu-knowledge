import { requireAdmin } from "@/server/auth/admin";
import { PortalAdminRepository } from "@/server/db/portal-repositories";

export async function GET({
  request,
  params,
}: {
  request: Request;
  params: { courseId: string };
}): Promise<Response> {
  try {
    await requireAdmin(request);
  } catch (error) {
    // API handlers must return auth Responses; throwing one becomes an H3 503.
    if (error instanceof Response) return error;
    throw error;
  }
  const courseId = Number(params.courseId);
  if (!Number.isSafeInteger(courseId) || courseId <= 0)
    return Response.json({ error: "INVALID_COURSE" }, { status: 400 });
  return Response.json(await new PortalAdminRepository().detail(courseId));
}
