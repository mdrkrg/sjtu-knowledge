import {
  type DlqParkReason,
  dlqParkReason,
  type GrantStatus,
} from "@sjtu-knowledge/provisioning-core";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CircleDashed,
  Clock3,
  LoaderCircle,
  PauseCircle,
  Trash2,
  XCircle,
} from "lucide-solid";
import type { Component } from "solid-js";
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
  // A purged workspace keeps its resource-mapping ledger, so the mapping
  // availability shortcut must not report it as usable.
  if (
    workspaceAvailable &&
    status !== "deleting" &&
    status !== "delete_error" &&
    status !== "purged"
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
  if (authorization === "pending" || course.provisioningStatus !== "active") {
    return { label: "等待开通", tone: "info", icon: LoaderCircle };
  }
  if (course.syncPausedAt !== null) {
    return { label: "已暂停", tone: "warning", icon: PauseCircle };
  }
  return { label: "已启用", tone: "success", icon: CheckCircle2 };
}

/** Admin-only pause switch display; authorization is not part of its response. */
export function pauseStatus(paused: boolean): StatusView {
  return paused
    ? { label: "已暂停", tone: "warning", icon: PauseCircle }
    : { label: "已启用", tone: "success", icon: CheckCircle2 };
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
  const Icon = props.status.icon;
  return (
    <Badge tone={props.status.tone}>
      <Icon size={16} />
      {props.status.label}
    </Badge>
  );
}
