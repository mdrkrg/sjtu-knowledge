import type { TeacherCourseSummary } from "@/shared/course-center";
import type { RosterMemberSummary } from "@/shared/roster";

export const guideTimestamp = "2026-08-01T01:00:00Z";
export const guideCourse: TeacherCourseSummary = {
  courseId: 990001,
  name: "数据结构入门",
  code: "CS-DEMO-101",
  termId: "demo",
  termName: "示例学期",
  canvasVisible: true,
  authorizationStatus: null,
  authorizationUpdatedAt: null,
  provisioningStatus: null,
  provisioningUpdatedAt: null,
  workspaceAvailable: false,
  contentSyncStatus: null,
  contentSyncCompletedAt: null,
  rosterSyncStatus: null,
  rosterSyncCompletedAt: null,
  syncPausedAt: null,
  syncPausedBy: null,
  syncPauseReason: null,
  freshTemporaryCredential: false,
};

export const guideMembers: RosterMemberSummary[] = [
  { sisId: "SIS-1001", email: "student1@example.edu", status: "active" },
  { sisId: "SIS-1002", email: "student2@example.edu", status: "active" },
  { sisId: "SIS-1003", email: "student3@example.edu", status: "active" },
  { sisId: "SIS-1004", email: "student4@example.edu", status: "active" },
  { sisId: "SIS-0901", email: "left.student@example.edu", status: "left" },
];

export const guideSearch = "student2";
export const guidePageSize = 3;
