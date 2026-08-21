import type {
  ContentSyncStatus,
  CourseTeacherStatus,
  GrantStatus,
  RosterSyncStatus,
} from "@sjtu-knowledge/provisioning-core";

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
  canvasConnection: "available" | "unavailable";
  resumedCourseId: number | null;
}

export const CONSENT_POLICY_VERSION = "2026-08";
