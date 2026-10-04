import { portalAuthRequiredResponse, resolvePortalSession } from "@/server/auth/session";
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
  if (!identity) return portalAuthRequiredResponse();
  const courseId = Number(params.courseId);
  if (!Number.isSafeInteger(courseId) || courseId <= 0)
    return Response.json({ error: "INVALID_COURSE" }, { status: 400 });
  const query = parseRosterQuery(request);
  if (!query) return Response.json({ error: "INVALID_QUERY" }, { status: 400 });
  if (!(await hasActiveTeacherAuthorization(courseId, identity.email)))
    return Response.json({ error: "FORBIDDEN" }, { status: 403 });
  const snapshot = await readRosterSnapshot(courseId, query);
  // The status drives a controlled teacher summary. Raw upstream diagnostics
  // belong only in the administrator response, not merely hidden by the UI.
  return Response.json({ ...snapshot, latestError: null });
}
