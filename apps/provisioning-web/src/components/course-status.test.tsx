import { DLQ_PARK_REASONS, type DlqParkReason } from "@sjtu-knowledge/provisioning-core";
import { describe, expect, it } from "vitest";
import { dlqDisposition, syncControlStatus, workspaceStatus } from "./course-status";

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

describe("dlqDisposition", () => {
  it("distinguishes the daemon park reasons from entries still cycling", () => {
    const parked: Array<[Exclude<DlqParkReason, null>, string]> = [
      ["retryCapReached", "重试预算耗尽"],
      ["unreplayable", "不可重放"],
    ];
    for (const [reason, label] of parked) {
      const status = dlqDisposition(`${DLQ_PARK_REASONS[reason]}: something went wrong`);
      expect(status.label).toBe(label);
      expect(status.tone).toBe("danger");
    }
  });

  it("keeps backoff and pending entries apart from parked ones", () => {
    expect(dlqDisposition(null).label).toBe("待重放");
    expect(dlqDisposition("boom during replay").label).toBe("退避重试中");
    expect(dlqDisposition("boom during replay").tone).toBe("warning");
  });

  it("matches park markers only as a prefix", () => {
    expect(dlqDisposition(`later mentions ${DLQ_PARK_REASONS.unreplayable}`).label).toBe(
      "退避重试中",
    );
  });
});
