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
