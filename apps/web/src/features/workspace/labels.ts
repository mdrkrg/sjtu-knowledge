import type { WorkspaceRole } from "@/shared/contracts";

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "所有者",
  admin: "管理员",
  contributor: "贡献者",
  viewer: "只读",
};

/** One role vocabulary for the switcher and the management panel. */
export function roleLabel(role: WorkspaceRole | string): string {
  return ROLE_LABELS[role as WorkspaceRole] ?? role;
}
