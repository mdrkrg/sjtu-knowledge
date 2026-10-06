import type { GrantStatus } from "@sjtu-knowledge/provisioning-core";
import { type DlqParkReason, dlqParkReason } from "@sjtu-knowledge/provisioning-core/status";
import AlertTriangle from "lucide-solid/icons/alert-triangle";
import Ban from "lucide-solid/icons/ban";
import CheckCircle2 from "lucide-solid/icons/check-circle-2";
import CircleDashed from "lucide-solid/icons/circle-dashed";
import Clock3 from "lucide-solid/icons/clock-3";
import LoaderCircle from "lucide-solid/icons/loader-circle";
import PauseCircle from "lucide-solid/icons/pause-circle";
import Trash2 from "lucide-solid/icons/trash-2";
import XCircle from "lucide-solid/icons/x-circle";
import type { Component } from "solid-js";
import { Dynamic } from "solid-js/web";
import { Badge } from "./ui";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface StatusView {
  label: string;
  tone: StatusTone;
  icon: Component<{ size?: number }>;
}

const AUTHORIZATION_STATUS: Record<string, StatusView> = {
  none: { label: "未授权", tone: "neutral", icon: CircleDashed },
  pending: { label: "权限开通中", tone: "info", icon: LoaderCircle },
  active: { label: "已授权", tone: "success", icon: CheckCircle2 },
  revoking: { label: "撤销中", tone: "warning", icon: Clock3 },
  revoked: { label: "未授权", tone: "neutral", icon: CircleDashed },
  revoke_failed: { label: "撤销失败", tone: "danger", icon: XCircle },
};

const CONTENT_STATUS: Record<string, StatusView> = {
  none: { label: "尚未开始", tone: "neutral", icon: CircleDashed },
  running: { label: "运行中", tone: "info", icon: LoaderCircle },
  success: { label: "成功", tone: "success", icon: CheckCircle2 },
  partial: { label: "部分成功", tone: "warning", icon: AlertTriangle },
  failed: { label: "失败", tone: "danger", icon: XCircle },
};

const ROSTER_STATUS: Record<string, StatusView> = {
  none: { label: "尚无记录", tone: "neutral", icon: CircleDashed },
  success: { label: "成功", tone: "success", icon: CheckCircle2 },
  partial: { label: "部分成功", tone: "warning", icon: AlertTriangle },
  failed: { label: "失败", tone: "danger", icon: XCircle },
};

export function authorizationStatus(status: string | null): StatusView {
  return AUTHORIZATION_STATUS[status ?? "none"] ?? AUTHORIZATION_STATUS.none;
}

export function workspaceStatus(
  status: GrantStatus | null,
  workspaceAvailable: boolean,
): StatusView {
  // The mapping availability shortcut only describes a usable workspace. A
  // purged grant has no mappings left — the workspace was physically removed
  // and a re-authorization rebuilds it — and a reauthorize grant needs the
  // teacher's Canvas connection restored first, so neither may report as
  // available from mappings alone. An archived course keeps its (frozen)
  // workspace, so mappings still mean "可用" there.
  if (
    workspaceAvailable &&
    status !== "deleting" &&
    status !== "delete_error" &&
    status !== "purged" &&
    status !== "reauthorize"
  ) {
    return { label: "可用", tone: "success", icon: CheckCircle2 };
  }
  const states: Record<GrantStatus | "none", StatusView> = {
    none: { label: "尚未创建", tone: "neutral", icon: CircleDashed },
    pending: { label: "创建中", tone: "info", icon: LoaderCircle },
    active: { label: "可用", tone: "success", icon: CheckCircle2 },
    error: { label: "创建失败", tone: "danger", icon: XCircle },
    reauthorize: { label: "需要恢复 Canvas 连接", tone: "warning", icon: AlertTriangle },
    archived: { label: "不可用", tone: "neutral", icon: Ban },
    deleting: { label: "删除中", tone: "warning", icon: LoaderCircle },
    delete_error: { label: "删除失败", tone: "danger", icon: XCircle },
    purged: { label: "已清除", tone: "neutral", icon: Trash2 },
  };
  return states[status ?? "none"];
}

export function contentStatus(status: string | null): StatusView {
  return CONTENT_STATUS[status ?? "none"] ?? CONTENT_STATUS.none;
}

export function rosterStatus(status: string | null): StatusView {
  return ROSTER_STATUS[status ?? "none"] ?? ROSTER_STATUS.none;
}

export function syncControlStatus(course: {
  authorizationStatus: string | null;
  provisioningStatus: GrantStatus | null;
  syncPausedAt: string | null;
}): StatusView {
  const authorization = course.authorizationStatus ?? "none";
  if (authorization === "none" || authorization === "revoked") {
    return { label: "未启用", tone: "neutral", icon: CircleDashed };
  }
  if (authorization === "revoking") {
    return { label: "撤销处理中", tone: "warning", icon: Clock3 };
  }
  if (authorization === "revoke_failed") {
    return { label: "撤销失败", tone: "danger", icon: XCircle };
  }
  // A retired course keeps its (frozen) workspace and datasource, so "已归档"
  // says what happened; a generic "等待开通" would read as pending work.
  if (course.provisioningStatus === "archived") {
    return { label: "已归档", tone: "neutral", icon: Ban };
  }
  if (authorization === "pending" || course.provisioningStatus !== "active") {
    return { label: "等待开通", tone: "info", icon: LoaderCircle };
  }
  if (course.syncPausedAt !== null) {
    return { label: "已暂停", tone: "warning", icon: PauseCircle };
  }
  return { label: "已启用", tone: "success", icon: CheckCircle2 };
}

/** Admin-only pause switch display; authorization is not part of its response.
 * A missing pause marker only says "not paused": on a grant that is no longer
 * active it must not read as a running switch, so the lifecycle decides before
 * the marker does. A retired course keeps its frozen datasource, so it is named
 * rather than left looking like work an operator should pick up. */
export function pauseStatus(status: GrantStatus | null, paused: boolean): StatusView {
  if (status === "archived") return { label: "已归档", tone: "neutral", icon: Ban };
  if (status !== "active") return { label: "未启用", tone: "neutral", icon: Ban };
  return paused
    ? { label: "已暂停", tone: "warning", icon: PauseCircle }
    : { label: "已启用", tone: "success", icon: CheckCircle2 };
}

/**
 * How an admin reads a grant's `last_sync_error`. The column holds the last
 * reason the grant moved, which is not always a failure: a retired course
 * records its archive reason there, so the settled state must not read as work
 * waiting on an operator.
 */
export function syncErrorView(status: GrantStatus | null): {
  tone: "warning" | "danger";
  label: string;
} {
  if (status === "archived") return { tone: "warning", label: "已归档" };
  return { tone: "danger", label: "待处理失败" };
}

/** Grant fields carrying one converge-owned operation's retry state. */
export interface GrantRetryState {
  syncPauseAttempts: number;
  syncPauseNextRetryAt: string | null;
  syncPauseExhaustedAt: string | null;
  syncPauseLastError: string | null;
  syncRequestAttempts: number;
  syncRequestNextRetryAt: string | null;
  syncRequestExhaustedAt: string | null;
  syncRequestLastError: string | null;
  credentialPushAttempts: number;
  credentialPushNextRetryAt: string | null;
  credentialPushExhaustedAt: string | null;
  credentialPushLastError: string | null;
  deleteAttempts: number;
  deleteNextRetryAt: string | null;
  deleteExhaustedAt: string | null;
  deleteLastError: string | null;
}

export interface ManagementRetryView {
  key: string;
  label: string;
  attempts: number;
  nextRetryAt: string | null;
  exhaustedAt: string | null;
  lastError: string | null;
}

/**
 * Retry state of the converge-owned management side effects, limited to the
 * operations that failed at least once. Read-only diagnostic for admins.
 */
export function managementRetries(grant: GrantRetryState): ManagementRetryView[] {
  const operations: ManagementRetryView[] = [
    {
      key: "pause",
      label: "暂停数据源",
      attempts: grant.syncPauseAttempts,
      nextRetryAt: grant.syncPauseNextRetryAt,
      exhaustedAt: grant.syncPauseExhaustedAt,
      lastError: grant.syncPauseLastError,
    },
    {
      key: "sync_request",
      label: "恢复同步",
      attempts: grant.syncRequestAttempts,
      nextRetryAt: grant.syncRequestNextRetryAt,
      exhaustedAt: grant.syncRequestExhaustedAt,
      lastError: grant.syncRequestLastError,
    },
    {
      key: "credential_push",
      label: "凭证推送",
      attempts: grant.credentialPushAttempts,
      nextRetryAt: grant.credentialPushNextRetryAt,
      exhaustedAt: grant.credentialPushExhaustedAt,
      lastError: grant.credentialPushLastError,
    },
    {
      key: "delete",
      label: "删除工作区",
      attempts: grant.deleteAttempts,
      nextRetryAt: grant.deleteNextRetryAt,
      exhaustedAt: grant.deleteExhaustedAt,
      lastError: grant.deleteLastError,
    },
  ];
  return operations.filter((operation) => operation.attempts > 0);
}

/** Read-only management operation disposition: exhausted or backing off. */
export function retryDisposition(exhaustedAt: string | null): StatusView {
  return exhaustedAt !== null
    ? { label: "已耗尽，需人工", tone: "danger", icon: Ban }
    : { label: "退避重试中", tone: "warning", icon: Clock3 };
}

const DLQ_PARKED: Record<Exclude<DlqParkReason, null>, StatusView> = {
  retryCapReached: { label: "重试预算耗尽", tone: "danger", icon: Ban },
  unreplayable: { label: "不可重放", tone: "danger", icon: XCircle },
};

/** Read-only dlq entry disposition: parked terminally, backing off, or pending. */
export function dlqDisposition(error: string | null): StatusView {
  const parked = dlqParkReason(error);
  if (parked !== null) return DLQ_PARKED[parked];
  return error === null
    ? { label: "待重放", tone: "neutral", icon: CircleDashed }
    : { label: "退避重试中", tone: "warning", icon: Clock3 };
}

export function StatusBadge(props: { status: StatusView }) {
  return (
    <Badge tone={props.status.tone}>
      <Dynamic component={props.status.icon} size={16} />
      {props.status.label}
    </Badge>
  );
}
