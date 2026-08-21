import { resolvePortalSession } from "@/server/auth/session";
import { hasActiveTeacherAuthorization, readRosterSnapshot } from "@/server/db/portal-repositories";
import { parseRosterQuery } from "@/server/roster-query";

export async function GET({
  request,
  params,
}: {
  request: Request;
  params: { courseId: string };
}): Promise<Response> {
  const identity = await resolvePortalSession(request);
  if (!identity) return Response.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const courseId = Number(params.courseId);
  if (!Number.isSafeInteger(courseId) || courseId <= 0)
    return Response.json({ error: "INVALID_COURSE" }, { status: 400 });
  const query = parseRosterQuery(request);
  if (!query) return Response.json({ error: "INVALID_QUERY" }, { status: 400 });
  if (!(await hasActiveTeacherAuthorization(courseId, identity.email)))
    return Response.json({ error: "FORBIDDEN" }, { status: 403 });
  return Response.json(await readRosterSnapshot(courseId, query));
}
