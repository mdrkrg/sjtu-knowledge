import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  identity: {
    id: "session-1",
    canvasUserId: "42",
    email: "admin@sjtu.edu.cn",
    displayName: "Admin",
  },
  bootstrapAdmins: vi.fn(),
  isAdmin: vi.fn(),
}));

vi.mock("./session", () => ({
  resolvePortalSession: vi.fn(async () => fixture.identity),
}));
vi.mock("../db/portal-repositories", () => ({
  PortalAdminRepository: class {
    bootstrapAdmins = fixture.bootstrapAdmins;
    isAdmin = fixture.isAdmin;
  },
}));

import { requireAdmin } from "./admin";

describe("Provisioning Administrator Allowlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPS_EMAIL_WHITELIST = "admin@sjtu.edu.cn, ops@sjtu.edu.cn";
  });

  it("authorizes by normalized Canvas profile email", async () => {
    fixture.isAdmin.mockResolvedValue(true);
    await expect(requireAdmin(new Request("https://portal.test/admin"))).resolves.toMatchObject({
      email: "admin@sjtu.edu.cn",
    });
    expect(fixture.bootstrapAdmins).toHaveBeenCalledWith("admin@sjtu.edu.cn, ops@sjtu.edu.cn");
    expect(fixture.isAdmin).toHaveBeenCalledWith("admin@sjtu.edu.cn");
  });

  it("rejects a Canvas profile email missing from the allowlist", async () => {
    fixture.isAdmin.mockResolvedValue(false);
    await expect(requireAdmin(new Request("https://portal.test/admin"))).rejects.toMatchObject({
      status: 403,
    });
  });
});
