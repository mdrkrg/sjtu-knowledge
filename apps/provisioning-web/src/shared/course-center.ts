import type {
  ContentSyncStatus,
  CourseTeacherStatus,
  GrantStatus,
  RosterSyncStatus,
} from "@sjtu-knowledge/provisioning-core";
import { isRevocationBlocked } from "@sjtu-knowledge/provisioning-core/status";

export interface CanvasCourseOption {
  id: number;
  name: string;
  code: string;
  workflowState: string;
  termId: string | null;
  termName: string | null;
}

export interface TeacherCourseSummary {
  courseId: number;
  name: string;
  code: string;
  termId: string | null;
  termName: string | null;
  canvasVisible: boolean;
  authorizationStatus: CourseTeacherStatus | null;
  authorizationUpdatedAt: string | null;
  provisioningStatus: GrantStatus | null;
  provisioningUpdatedAt: string | null;
  workspaceAvailable: boolean;
  contentSyncStatus: ContentSyncStatus | null;
  contentSyncCompletedAt: string | null;
  rosterSyncStatus: RosterSyncStatus | null;
  rosterSyncCompletedAt: string | null;
  syncPausedAt: string | null;
  syncPausedBy: string | null;
  syncPauseReason: string | null;
  freshTemporaryCredential: boolean;
}

export interface TeacherCourseCenterResponse {
  courses: TeacherCourseSummary[];
  /**
   * "available" when Canvas answered; "expired" when Canvas rejected every
   * candidate (reconnect); "unavailable" when a Canvas read failed for another
   * reason (retry); "none" when there are no credential candidates.
   */
  canvasConnection: "available" | "expired" | "none" | "unavailable";
  resumedCourseId: number | null;
}

/**
 * Whether the card offers the 撤销授权 action. The repository refuses exactly the
 * statuses where a deletion is already rolling forward or the workspace is
 * already gone, so offering them would end in a validation error and no state
 * change. A pending or failed provisioning keeps its own recovery path
 * instead, which is why those two are excluded here but not in the store.
 */
export function canRevokeAuthorization(course: TeacherCourseSummary): boolean {
  if (course.authorizationStatus !== "active") return false;
  if (course.provisioningStatus === "pending" || course.provisioningStatus === "error") {
    return false;
  }
  return !isRevocationBlocked(course.provisioningStatus);
}

/**
 * Copy for the error codes the course APIs answer with. A teacher whose
 * authorization is missing and an admin outside the whitelist hit the same
 * refusals, so one table serves both pages; the codes are part of the API
 * contract, the copy is not.
 */
export const COURSE_ACTION_ERROR_MESSAGES: Record<string, string> = {
  AUTH_REQUIRED: "登录已失效。请回到 Canvas 重新进入课程知识库管理中心。",
  CANVAS_UNAVAILABLE: "暂时无法读取 Canvas，未提交课程授权，请稍后重试。",
  COURSE_NOT_AUTHORIZED:
    "这门课程不在你可管理的范围内，或已不再对你可见。请从 Canvas 课程内重新进入。",
  FORBIDDEN: "当前账号没有执行这项操作的权限。教师需要有效的课程授权，管理员需要在管理员名单内。",
  INVALID_COURSE_STATE: "课程当前状态不允许这项操作，请刷新后重试，若长时间没有变化请联系管理员。",
  COURSE_NOT_FOUND: "门户中没有这门课程。它可能已被移除，或尚未开通。",
  INVALID_INPUT: "提交的信息不完整或已过期，请刷新页面后重试。",
  INVALID_COMMAND: "页面版本已过期，请刷新后重试，若持续出现请联系管理员。",
  INTERNAL_ERROR: "服务暂时不可用，请刷新后重试，若持续出现请联系管理员。",
};

/**
 * The operator-facing message for a failed course action. An unmapped code
 * still tells the reader what to do instead of hiding the failure behind a
 * generic line.
 */
export function courseActionErrorMessage(status: number, code: string | undefined): string {
  if (status === 401) return COURSE_ACTION_ERROR_MESSAGES.AUTH_REQUIRED;
  if (code && COURSE_ACTION_ERROR_MESSAGES[code]) return COURSE_ACTION_ERROR_MESSAGES[code];
  return "操作失败，请刷新后重试。";
}

/**
 * The copy for a failed course action, reading the API's error code out of the
 * body when there is one. A body that is not JSON (the admin whitelist answers
 * 403 with plain text) still maps by status.
 */
export async function courseActionErrorMessageFromResponse(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return courseActionErrorMessage(response.status, body?.error);
}
