import { z } from "zod";
import {
  type CredentialCandidate,
  loadCredentialCandidates,
  selectCanvasCredential,
} from "@/server/auth/canvas-credential";
import { portalCsrfRejection } from "@/server/auth/csrf";
import { portalAuthRequiredResponse, resolvePortalSession } from "@/server/auth/session";
import {
  getCanvasTeacherProfile,
  isCanvasCredentialRejected,
  listCanvasTeacherCourses,
} from "@/server/canvas/client";
import { logger } from "@/server/logger";
import { authorizeCourses } from "@/server/provisioning/authorize";
import { PostgresAuthorizationStore } from "@/server/provisioning/postgres-store";

const inputSchema = z.object({
  courseIds: z.array(z.number().int().positive()).min(1),
  recovery: z.boolean().optional(),
});

export async function POST({ request }: { request: Request }): Promise<Response> {
  const rejected = portalCsrfRejection(request);
  if (rejected) return rejected;
  try {
    return await authorizeRequest(request);
  } catch (error) {
    logger.error({ err: error }, "authorize.failed");
    return Response.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}

async function authorizeRequest(request: Request): Promise<Response> {
  const session = await resolvePortalSession(request);
  if (!session) return portalAuthRequiredResponse();
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "INVALID_INPUT" }, { status: 400 });
  const candidates = await loadCredentialCandidates(session);
  const authRequired = () => Response.json({ error: "CANVAS_AUTH_REQUIRED" }, { status: 409 });
  let selection: {
    candidate: CredentialCandidate;
    value: Awaited<ReturnType<typeof listCanvasTeacherCourses>>;
  };
  try {
    if (input.data.recovery) {
      if (!candidates.temporary) return authRequired();
      selection = {
        candidate: candidates.temporary,
        value: await listCanvasTeacherCourses(candidates.temporary.accessToken),
      };
    } else {
      selection = await selectCanvasCredential(candidates, session.email, listCanvasTeacherCourses);
    }
  } catch (error) {
    logger.warn({ err: error }, "authorize.credential_selection_failed");
    if (isCanvasCredentialRejected(error)) return authRequired();
    return Response.json({ error: "CANVAS_UNAVAILABLE" }, { status: 503 });
  }
  const allowed = selection.value;
  const selected = allowed.filter((course) => input.data.courseIds.includes(course.id));
  if (selected.length !== new Set(input.data.courseIds).size)
    return Response.json({ error: "COURSE_NOT_AUTHORIZED" }, { status: 403 });
  // Consent-time SIS capture seeds the deterministic WeKnora account key
  // (<sis>@users.lti.invalid). The login session already carries the sis id
  // when Canvas supplied it at login (LTI custom claim, or the OAuth profile
  // call); fall back to a fresh profile read when it does not. Capture is
  // best-effort: the daemon sweep re-resolves the sis id from the Canvas
  // teacher list, so a failure here degrades to null and must not block
  // authorization.
  let teacherSisUserId: string | null = session.sisUserId ?? null;
  if (teacherSisUserId === null) {
    try {
      teacherSisUserId = (await getCanvasTeacherProfile(selection.candidate.accessToken)).sisUserId;
    } catch (error) {
      logger.debug({ err: error }, "authorize.sis_capture_failed");
      teacherSisUserId = null;
    }
  }
  const result = await authorizeCourses(new PostgresAuthorizationStore(), {
    teacherEmail: session.email,
    teacherSisUserId,
    credential:
      selection.candidate.source === "temporary"
        ? {
            accessToken: selection.candidate.accessToken,
            refreshToken: selection.candidate.refreshToken,
            expiresAt: selection.candidate.expiresAt,
          }
        : null,
    courses: selected,
    authorizedAt: new Date(),
    authorizationTransactionId: candidates.authorizationTransactionId,
    portalIdentity: {
      sessionId: session.id,
      canvasUserId: session.canvasUserId,
      email: session.email,
    },
  });
  return Response.json(
    { accepted: selected.map((course) => course.id), deferred: result.deferred },
    { status: 202 },
  );
}
