import type {
  ContentSyncStatus,
  CourseTeacherStatus,
  GrantStatus,
  RosterSyncStatus,
} from "@sjtu-knowledge/provisioning-core";
import { type CredentialCandidates, selectCanvasCredential } from "@/server/auth/canvas-credential";
import { type CanvasTeacherCourse, isCanvasCredentialRejected } from "@/server/canvas/client";
import { logger } from "@/server/logger";
import type { TeacherCourseCenterResponse, TeacherCourseSummary } from "@/shared/course-center";
import { listTeacherCourses } from "../db/portal-repositories";

export async function buildTeacherCourseCenter(
  teacherEmail: string,
  candidates: CredentialCandidates,
  loadCanvasCourses: (accessToken: string) => Promise<CanvasTeacherCourse[]>,
): Promise<TeacherCourseCenterResponse> {
  const localCourses = await listTeacherCourses(teacherEmail);
  let canvasCourses: CanvasTeacherCourse[] = [];
  let canvasConnection: TeacherCourseCenterResponse["canvasConnection"] = "none";
  if (candidates.durable || candidates.temporary) {
    try {
      const selection = await selectCanvasCredential(candidates, teacherEmail, loadCanvasCourses);
      canvasCourses = selection.value;
      canvasConnection = "available";
    } catch (error) {
      if (isCanvasCredentialRejected(error)) {
        canvasConnection = "expired";
      } else {
        canvasConnection = "unavailable";
        logger.warn({ err: error }, "course_center_canvas_unavailable");
      }
    }
  }

  const byCourseId = new Map<number, TeacherCourseSummary>();
  for (const local of localCourses) {
    byCourseId.set(local.courseId, {
      courseId: local.courseId,
      name: local.courseName || `Canvas 课程 ${local.courseId}`,
      code: local.courseCode || "未记录 code",
      termId: local.termId,
      termName: local.termName,
      canvasVisible: false,
      authorizationStatus: local.authorizationStatus as CourseTeacherStatus,
      authorizationUpdatedAt: local.authorizationUpdatedAt?.toISOString() ?? null,
      provisioningStatus: local.status as GrantStatus,
      provisioningUpdatedAt: local.updatedAt.toISOString(),
      workspaceAvailable: local.tenantId !== null && local.kbId !== null && local.dsId !== null,
      contentSyncStatus: local.contentSyncStatus as ContentSyncStatus | null,
      contentSyncCompletedAt: local.contentSyncCompletedAt?.toISOString() ?? null,
      rosterSyncStatus: local.rosterSyncStatus as RosterSyncStatus | null,
      rosterSyncCompletedAt: local.rosterSyncCompletedAt?.toISOString() ?? null,
      syncPausedAt: local.syncPausedAt?.toISOString() ?? null,
      syncPausedBy: local.syncPausedBy,
      syncPauseReason: local.syncPauseReason,
      freshTemporaryCredential: candidates.temporary !== null,
    });
  }
  for (const canvas of canvasCourses) {
    const local = byCourseId.get(canvas.id);
    byCourseId.set(canvas.id, {
      courseId: canvas.id,
      name: canvas.name,
      code: canvas.code,
      termId: canvas.termId,
      termName: canvas.termName,
      canvasVisible: true,
      authorizationStatus: local?.authorizationStatus ?? null,
      authorizationUpdatedAt: local?.authorizationUpdatedAt ?? null,
      provisioningStatus: local?.provisioningStatus ?? null,
      provisioningUpdatedAt: local?.provisioningUpdatedAt ?? null,
      workspaceAvailable: local?.workspaceAvailable ?? false,
      contentSyncStatus: local?.contentSyncStatus ?? null,
      contentSyncCompletedAt: local?.contentSyncCompletedAt ?? null,
      rosterSyncStatus: local?.rosterSyncStatus ?? null,
      rosterSyncCompletedAt: local?.rosterSyncCompletedAt ?? null,
      syncPausedAt: local?.syncPausedAt ?? null,
      syncPausedBy: local?.syncPausedBy ?? null,
      syncPauseReason: local?.syncPauseReason ?? null,
      freshTemporaryCredential: candidates.temporary !== null,
    });
  }

  logger.info(
    {
      canvasConnection,
      durableCredential: candidates.durable !== null,
      temporaryCredential: candidates.temporary !== null,
      canvasCourseCount: canvasCourses.length,
    },
    "course_center_connection_resolved",
  );

  return {
    courses: [...byCourseId.values()].sort(compareCourses),
    canvasConnection,
    resumedCourseId: null,
  };
}

function compareCourses(left: TeacherCourseSummary, right: TeacherCourseSummary): number {
  const term = (right.termName ?? "").localeCompare(left.termName ?? "", "zh-CN", {
    numeric: true,
  });
  if (term !== 0) return term;
  const priority = coursePriority(left) - coursePriority(right);
  return priority !== 0 ? priority : left.name.localeCompare(right.name, "zh-CN");
}

function coursePriority(course: TeacherCourseSummary): number {
  if (!course.canvasVisible || course.provisioningStatus === "error") return 0;
  if (
    course.authorizationStatus === "pending" ||
    course.authorizationStatus === "revoking" ||
    course.authorizationStatus === "revoke_failed" ||
    course.provisioningStatus === "pending" ||
    course.provisioningStatus === "deleting"
  )
    return 1;
  if (course.authorizationStatus === "active") return 2;
  return 3;
}
