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
   * "available" when a Canvas credential answered; "expired" when credentials
   * exist but none work (reconnect); "none" when the teacher has never linked
   * Canvas (first-time connect).
   */
  canvasConnection: "available" | "expired" | "none";
  resumedCourseId: number | null;
}

export const CONSENT_POLICY_VERSION = "2026-08";

/**
 * Whether the card offers 「撤销授权」. The repository refuses exactly the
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
const COURSE_ACTION_ERROR_MESSAGES: Record<string, string> = {
  AUTH_REQUIRED: "登录已失效。请回到 Canvas 重新进入供给门户。",
  CANVAS_AUTH_REQUIRED: "你的 Canvas 凭证已失效，需要重新连接 Canvas。",
  COURSE_NOT_AUTHORIZED:
    "这门课程不在你的可管理范围，或已不再对你可见。请从 Canvas 课程内重新进入；必要时联系管理员。",
  FORBIDDEN: "当前账号没有执行这项操作的权限。教师需要有效的课程授权，管理员需要在运维白名单内。",
  INVALID_COURSE_STATE:
    "课程当前状态不允许这项操作。请刷新状态后重试；若长时间没有变化请联系管理员。",
  COURSE_NOT_FOUND: "门户中没有这门课程。请刷新状态；课程可能已被移除，或尚未开通服务。",
  INVALID_INPUT: "提交的信息不完整或已过期。请刷新页面后重试。",
  INVALID_COMMAND: "门户与服务端的操作集合不一致。请刷新页面；若持续出现请联系管理员。",
  INTERNAL_ERROR: "门户内部错误。请刷新后重试；若持续出现请联系管理员。",
};

/**
 * The operator-facing message for a failed course action. An unmapped code
 * still tells the reader what to do instead of hiding the failure behind a
 * generic line.
 */
export function courseActionErrorMessage(status: number, code: string | undefined): string {
  if (status === 401) return COURSE_ACTION_ERROR_MESSAGES.AUTH_REQUIRED;
  if (code && COURSE_ACTION_ERROR_MESSAGES[code]) return COURSE_ACTION_ERROR_MESSAGES[code];
  return "操作失败，请刷新后重试或联系管理员。";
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
