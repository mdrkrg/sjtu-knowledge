import { describe, expect, it } from "vitest";
import { syncControlStatus } from "./course-status";

const activeCourse = {
  authorizationStatus: "active",
  provisioningStatus: "active" as const,
  syncPausedAt: null,
};

describe("syncControlStatus", () => {
  it("does not report synchronization as enabled before authorization", () => {
    expect(
      syncControlStatus({
        ...activeCourse,
        authorizationStatus: null,
        provisioningStatus: null,
      }).label,
    ).toBe("未启用");
  });

  it("shows pending while authorization or provisioning is incomplete", () => {
    expect(syncControlStatus({ ...activeCourse, authorizationStatus: "pending" }).label).toBe(
      "等待开通",
    );
    expect(syncControlStatus({ ...activeCourse, provisioningStatus: "pending" }).label).toBe(
      "等待开通",
    );
  });

  it("separates enabled synchronization from a paused control", () => {
    expect(syncControlStatus(activeCourse).label).toBe("已启用");
    expect(syncControlStatus({ ...activeCourse, syncPausedAt: "2026-08-21T00:00:00Z" }).label).toBe(
      "已暂停",
    );
  });
});
