import { DLQ_PARK_REASONS, type DlqParkReason } from "@sjtu-knowledge/provisioning-core/status";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import {
  authorizationStatus,
  dlqDisposition,
  type GrantRetryState,
  managementRetries,
  pauseStatus,
  retryDisposition,
  StatusBadge,
  type StatusView,
  syncControlStatus,
  syncErrorView,
  workspaceStatus,
} from "./course-status";

afterEach(cleanup);

it("updates the status icon and label when the status changes", () => {
  const [status, setStatus] = createSignal<StatusView>({
    label: "未授权",
    tone: "neutral",
    icon: () => <span>尚未开通图标</span>,
  });
  render(() => <StatusBadge status={status()} />);
  setStatus({ label: "权限开通中", tone: "info", icon: () => <span>正在开通图标</span> });
  expect(screen.getByText("权限开通中")).toBeTruthy();
  expect(screen.getByText("正在开通图标")).toBeTruthy();
  expect(screen.queryByText("尚未开通图标")).toBeNull();
});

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

  it("surfaces a failed revocation instead of a generic disabled state", () => {
    const status = syncControlStatus({ ...activeCourse, authorizationStatus: "revoke_failed" });
    expect(status.label).toBe("撤销失败");
    expect(status.tone).toBe("danger");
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

  it("names a retired course as archived instead of waiting for provisioning", () => {
    const status = syncControlStatus({ ...activeCourse, provisioningStatus: "archived" });
    expect(status.label).toBe("已归档");
    expect(status.tone).toBe("neutral");
  });
});

describe("pauseStatus", () => {
  it("does not read a missing pause marker on a retired grant as a live switch", () => {
    expect(pauseStatus("purged", false).label).toBe("未启用");
    expect(pauseStatus("purged", false).tone).toBe("neutral");
    expect(pauseStatus("archived", false).label).toBe("已归档");
  });

  it("keeps the switch labels of a grant that is still active", () => {
    expect(pauseStatus("active", false).label).toBe("已启用");
    expect(pauseStatus("active", true).label).toBe("已暂停");
    expect(pauseStatus("active", true).tone).toBe("warning");
  });
});

describe("syncErrorView", () => {
  it("reports a retired course's archive reason as state, not pending work", () => {
    expect(syncErrorView("archived")).toEqual({ tone: "warning", label: "已归档" });
  });

  it("keeps a real failure marked as pending work", () => {
    expect(syncErrorView("error")).toEqual({ tone: "danger", label: "待处理失败" });
    expect(syncErrorView(null)).toEqual({ tone: "danger", label: "待处理失败" });
  });
});

describe("workspaceStatus", () => {
  it("reports a purged workspace as cleared despite a stale availability flag", () => {
    const status = workspaceStatus("purged", true);
    expect(status.label).toBe("已清除");
    expect(status.tone).toBe("neutral");
  });

  it("keeps the frozen archive accessible while distinct from purged", () => {
    expect(workspaceStatus("archived", true).label).toBe("可用");
    expect(workspaceStatus("purged", true).label).toBe("已清除");
  });

  it("reports a reauthorizing course as needing recovery despite mappings", () => {
    const status = workspaceStatus("reauthorize", true);
    expect(status.label).toBe("需要恢复 Canvas 连接");
    expect(status.tone).toBe("warning");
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

const retryGrant: GrantRetryState = {
  syncPauseAttempts: 0,
  syncPauseNextRetryAt: null,
  syncPauseExhaustedAt: null,
  syncPauseLastError: null,
  syncRequestAttempts: 2,
  syncRequestNextRetryAt: "2026-08-21T00:05:00Z",
  syncRequestExhaustedAt: null,
  syncRequestLastError: "temporary",
  credentialPushAttempts: 0,
  credentialPushNextRetryAt: null,
  credentialPushExhaustedAt: null,
  credentialPushLastError: null,
  deleteAttempts: 5,
  deleteNextRetryAt: null,
  deleteExhaustedAt: "2026-08-21T00:00:00Z",
  deleteLastError: "permanent",
};

describe("management retry diagnostics", () => {
  it("lists only the operations that failed at least once", () => {
    const retries = managementRetries(retryGrant);
    expect(retries.map((retry) => retry.key)).toEqual(["sync_request", "delete"]);
    expect(retries[1]?.exhaustedAt).toBe("2026-08-21T00:00:00Z");
  });

  it("distinguishes exhausted operations from ones still backing off", () => {
    expect(retryDisposition(null).label).toBe("退避重试中");
    expect(retryDisposition("2026-08-21T00:00:00Z").label).toBe("已耗尽，需人工");
    expect(retryDisposition("2026-08-21T00:00:00Z").tone).toBe("danger");
  });

  it("shows a failed revocation as an explicit authorization state", () => {
    expect(authorizationStatus("revoke_failed").label).toBe("撤销失败");
    expect(authorizationStatus("revoke_failed").tone).toBe("danger");
  });
});
