import { describe, expect, it } from "vitest";
import { canGrantWorkspaceRole, grantableWorkspaceRoles } from "./workspacePermissions";

describe("workspace role grants", () => {
  it("lets owners transfer ownership and grant every role", () => {
    expect(grantableWorkspaceRoles("owner")).toEqual(["owner", "admin", "contributor", "viewer"]);
  });

  it("keeps admins below owner and admin memberships", () => {
    expect(grantableWorkspaceRoles("admin")).toEqual(["contributor", "viewer"]);
    expect(canGrantWorkspaceRole("admin", "owner")).toBe(false);
    expect(canGrantWorkspaceRole("admin", "admin")).toBe(false);
    expect(canGrantWorkspaceRole("admin", "contributor")).toBe(true);
  });

  it("does not let content roles manage membership", () => {
    expect(grantableWorkspaceRoles("contributor")).toEqual([]);
    expect(canGrantWorkspaceRole("viewer", "viewer")).toBe(false);
  });
});
