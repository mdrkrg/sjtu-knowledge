import { loadCredentialCandidates, selectCanvasCredential } from "@/server/auth/canvas-credential";
import { portalAuthRequiredResponse, resolvePortalSession } from "@/server/auth/session";
import { listCanvasTeacherCourses } from "@/server/canvas/client";

export async function GET({ request }: { request: Request }): Promise<Response> {
  const session = await resolvePortalSession(request);
  if (!session) return portalAuthRequiredResponse();
  const candidates = await loadCredentialCandidates(session);
  try {
    const selected = await selectCanvasCredential(candidates, listCanvasTeacherCourses);
    return Response.json({ courses: selected.value });
  } catch {
    return Response.json({ error: "CANVAS_AUTH_REQUIRED" }, { status: 409 });
  }
}
