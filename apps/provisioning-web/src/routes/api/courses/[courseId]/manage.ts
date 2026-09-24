import { z } from "zod";
import { requireAdmin } from "@/server/auth/admin";
import { portalCsrfRejection } from "@/server/auth/csrf";
import { portalAuthRequiredResponse, resolvePortalSession } from "@/server/auth/session";
import { logger } from "@/server/logger";
import {
  type CourseManagementActor,
  CourseManagementError,
  manageCourse,
} from "@/server/provisioning/course-management";
import { PostgresCourseManagementStore } from "@/server/provisioning/course-management-store";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pause"), reason: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal("resume") }),
  z.object({ action: z.literal("resync") }),
  z.object({ action: z.literal("revoke"), confirmDeletion: z.boolean().optional() }),
]);

export async function POST({
  request,
  params,
}: {
  request: Request;
  params: { courseId: string };
}): Promise<Response> {
  const rejected = portalCsrfRejection(request);
  if (rejected) return rejected;
  const courseId = z.coerce.number().int().positive().safeParse(params.courseId);
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!courseId.success || !body.success) {
    return Response.json({ error: "INVALID_COMMAND" }, { status: 400 });
  }
  try {
    const actor = await resolveActor(request, body.data.action);
    const command =
      body.data.action === "pause"
        ? { type: "pause" as const, courseId: courseId.data, reason: body.data.reason }
        : body.data.action === "resume"
          ? { type: "resume" as const, courseId: courseId.data }
          : body.data.action === "resync"
            ? { type: "resync" as const, courseId: courseId.data }
            : {
                type: "revoke" as const,
                courseId: courseId.data,
                confirmDeletion: body.data.confirmDeletion,
              };
    return Response.json(await manageCourse(new PostgresCourseManagementStore(), actor, command));
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof CourseManagementError) {
      logger.info(
        { action: body.data.action, course_id: courseId.data, error: error.code },
        "course.command_rejected",
      );
      if (error.code === "DELETION_CONFIRMATION_REQUIRED") {
        return Response.json(
          { error: error.code, activeStudentCount: error.details?.activeStudentCount ?? null },
          { status: 409 },
        );
      }
      const status =
        error.code === "COURSE_NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : 422;
      return Response.json({ error: error.code }, { status });
    }
    logger.error(
      { err: error, action: body.data.action, course_id: courseId.data },
      "course.command_failed",
    );
    return Response.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}

async function resolveActor(request: Request, action: string): Promise<CourseManagementActor> {
  if (request.headers.get("x-course-management-as") === "admin") {
    const identity = await requireAdmin(request);
    return { kind: "admin", canvasUserId: identity.canvasUserId, email: identity.email };
  }
  const identity = await resolvePortalSession(request);
  if (!identity) throw portalAuthRequiredResponse();
  if (action === "revoke" || action === "pause" || action === "resume" || action === "resync") {
    return { kind: "teacher", canvasUserId: identity.canvasUserId, email: identity.email };
  }
  throw new Response("Forbidden", { status: 403 });
}
