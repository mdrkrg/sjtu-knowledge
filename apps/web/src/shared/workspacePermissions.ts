import type { WorkspaceRole } from "./contracts";

const OWNER_GRANTABLE_ROLES = ["owner", "admin", "contributor", "viewer"] as const;
const ADMIN_GRANTABLE_ROLES = ["contributor", "viewer"] as const;
const NO_GRANTABLE_ROLES: readonly WorkspaceRole[] = [];

export function grantableWorkspaceRoles(actor: string): readonly WorkspaceRole[] {
  if (actor === "owner") return OWNER_GRANTABLE_ROLES;
  if (actor === "admin") return ADMIN_GRANTABLE_ROLES;
  return NO_GRANTABLE_ROLES;
}

export function canGrantWorkspaceRole(actor: string, target: WorkspaceRole): boolean {
  return grantableWorkspaceRoles(actor).includes(target);
}
