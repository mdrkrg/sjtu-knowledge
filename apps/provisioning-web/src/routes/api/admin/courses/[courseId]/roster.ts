import { requireAdmin } from "@/server/auth/admin";
import { PortalAdminRepository, readRosterSnapshot } from "@/server/db/portal-repositories";
import { parseRosterQuery } from "@/server/roster-query";

export async function GET({
  request,
  params,
}: {
  request: Request;
  params: { courseId: string };
}): Promise<Response> {
  const actor = await requireAdmin(request);
  const courseId = Number(params.courseId);
  if (!Number.isSafeInteger(courseId) || courseId <= 0)
    return Response.json({ error: "INVALID_COURSE" }, { status: 400 });
  const query = parseRosterQuery(request);
  if (!query) return Response.json({ error: "INVALID_QUERY" }, { status: 400 });
  const repository = new PortalAdminRepository();
  await repository.audit(actor, "roster.view", "course", String(courseId), {
    status: query.status,
    page: query.page,
  });
  return Response.json(await readRosterSnapshot(courseId, query));
}
