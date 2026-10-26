import type {
  KnowledgeBaseType,
  WorkspaceInvitationStatus,
  WorkspaceRole,
} from "@/shared/contracts";
import type { WorkflowId } from "./model";

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "所有者",
  admin: "管理员",
  contributor: "贡献者",
  viewer: "只读",
};

/** One role vocabulary for the switcher and the management panel. */
export function roleLabel(role: string): string {
  return ROLE_LABELS[role as WorkspaceRole] ?? role;
}

const WORKFLOW_LABELS: Record<WorkflowId, string> = {
  blank: "新对话",
  quiz: "Quiz 生成",
  cheatsheet: "Cheatsheet",
  "crash-course": "速通计划",
};

/** Session workflow names for badges and lists; never the raw id. */
export function workflowLabel(workflowId: WorkflowId): string {
  return WORKFLOW_LABELS[workflowId];
}

const INVITATION_STATUS_LABELS: Record<WorkspaceInvitationStatus, string> = {
  pending: "待接受",
  accepted: "已接受",
  declined: "已拒绝",
  revoked: "已撤销",
  expired: "已过期",
};

export function invitationStatusLabel(status: WorkspaceInvitationStatus): string {
  return INVITATION_STATUS_LABELS[status] ?? status;
}

const KNOWLEDGE_BASE_TYPE_LABELS: Record<KnowledgeBaseType, string> = {
  document: "文档库",
  faq: "问答库",
};

export function knowledgeBaseTypeLabel(type: KnowledgeBaseType): string {
  return KNOWLEDGE_BASE_TYPE_LABELS[type] ?? type;
}

/** Dates in the interface use one locale and no raw ISO strings. */
export function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" }).format(date);
}
