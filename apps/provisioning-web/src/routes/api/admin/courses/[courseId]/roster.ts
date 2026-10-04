import { requireAdmin } from "@/server/auth/admin";
import type { PortalIdentity } from "@/server/auth/session";
import { PortalAdminRepository, readRosterSnapshot } from "@/server/db/portal-repositories";
import { parseRosterQuery } from "@/server/roster-query";

export async function GET({
  request,
  params,
}: {
  request: Request;
  params: { courseId: string };
}): Promise<Response> {
  let actor: PortalIdentity;
  try {
    actor = await requireAdmin(request);
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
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
