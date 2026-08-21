import { loadCredentialCandidates } from "@/server/auth/canvas-credential";
import { resolvePortalSession } from "@/server/auth/session";
import { listCanvasTeacherCourses } from "@/server/canvas/client";
import { buildTeacherCourseCenter } from "@/server/provisioning/course-center";

export async function GET({ request }: { request: Request }): Promise<Response> {
  const identity = await resolvePortalSession(request);
  if (!identity) return Response.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const candidates = await loadCredentialCandidates(identity);
  const center = await buildTeacherCourseCenter(
    identity.email,
    candidates,
    listCanvasTeacherCourses,
  );
  return Response.json(center);
}
