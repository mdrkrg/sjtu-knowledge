import { requireAdmin } from "@/server/auth/admin";
import { PortalAdminRepository } from "@/server/db/portal-repositories";

export async function GET({
  request,
  params,
}: {
  request: Request;
  params: { courseId: string };
}): Promise<Response> {
  await requireAdmin(request);
  const courseId = Number(params.courseId);
  if (!Number.isSafeInteger(courseId) || courseId <= 0)
    return Response.json({ error: "INVALID_COURSE" }, { status: 400 });
  return Response.json(await new PortalAdminRepository().detail(courseId));
}
