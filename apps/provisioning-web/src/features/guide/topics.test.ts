import { expect, it } from "vitest";
import type { TeacherCourseSummary } from "@/shared/course-center";
import { guideCourse } from "./fixtures";
import { defaultGuideTopic, type GuideTopic } from "./topics";

const course: TeacherCourseSummary = {
  ...guideCourse,
  authorizationStatus: "active",
  provisioningStatus: "active",
  workspaceAvailable: true,
  contentSyncStatus: "success",
  rosterSyncStatus: "success",
};

it.each([
  [{}, "manage"],
  [{ authorizationStatus: null }, "authorize"],
  [{ authorizationStatus: "pending" }, "progress"],
  [{ provisioningStatus: "pending" }, "progress"],
  [{ workspaceAvailable: false, provisioningStatus: null }, "progress"],
  [{ syncPausedAt: "2026-08-01", contentSyncStatus: "failed" }, "resume"],
  [{ contentSyncStatus: "failed" }, "resync"],
  [{ contentSyncStatus: "partial", rosterSyncStatus: "failed" }, "resync"],
  [{ rosterSyncStatus: "partial" }, "roster"],
  [{ rosterSyncStatus: null }, "roster"],
  [{ provisioningStatus: "reauthorize", authorizationStatus: null }, "connection"],
  [{ provisioningStatus: "error", contentSyncStatus: "failed" }, "creationError"],
  [{ authorizationStatus: "revoking" }, "revoke"],
  [{ authorizationStatus: "revoked" }, "revoke"],
  [{ authorizationStatus: "revoke_failed" }, "revokeFailed"],
  [{ provisioningStatus: "deleting", authorizationStatus: "revoking" }, "deleting"],
  [{ provisioningStatus: "delete_error", authorizationStatus: "revoked" }, "deleteError"],
  [{ provisioningStatus: "purged", authorizationStatus: "revoked" }, "purged"],
  [{ provisioningStatus: "archived" }, "archived"],
  [{ canvasVisible: false, provisioningStatus: "reauthorize" }, "invisible"],
] satisfies [
  Partial<TeacherCourseSummary>,
  GuideTopic,
][])("selects help for %j", (patch, topic) => {
  expect(defaultGuideTopic({ kind: "course", course: { ...course, ...patch } })).toBe(topic);
});

it("offers account help without any course and distinguishes first connection from expiry", () => {
  expect(defaultGuideTopic({ kind: "connection", status: "none" })).toBe("connect");
  expect(defaultGuideTopic({ kind: "connection", status: "expired" })).toBe("connection");
});

it("offers status definitions independently of course or connection state", () => {
  expect(defaultGuideTopic({ kind: "statuses" })).toBe("statuses");
});
