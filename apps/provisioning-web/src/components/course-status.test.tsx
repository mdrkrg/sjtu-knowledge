import { describe, expect, it } from "vitest";
import { syncControlStatus, workspaceStatus } from "./course-status";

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

describe("workspaceStatus", () => {
  it("reports a purged workspace as cleared even when the ledger keeps mappings", () => {
    const status = workspaceStatus("purged", true);
    expect(status.label).toBe("已清除");
    expect(status.tone).toBe("neutral");
  });

  it("keeps the frozen archive accessible while distinct from purged", () => {
    expect(workspaceStatus("archived", true).label).toBe("可用");
    expect(workspaceStatus("purged", true).label).toBe("已清除");
  });
});
