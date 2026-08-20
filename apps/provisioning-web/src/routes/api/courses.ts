import { resolvePortalSession } from "@/server/auth/session";
import { listTeacherCourses } from "@/server/db/portal-repositories";

export async function GET({ request }: { request: Request }): Promise<Response> {
  const identity = await resolvePortalSession(request);
  if (!identity) throw new Response("Authentication required", { status: 401 });
  const courses = await listTeacherCourses(identity.email);
  return Response.json({ courses });
}
