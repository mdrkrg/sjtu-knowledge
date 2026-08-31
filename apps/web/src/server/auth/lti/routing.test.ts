import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const poolConfig = vi.hoisted(() => ({ current: undefined as unknown }));
const poolEnd = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const query = vi.hoisted(() => vi.fn());

vi.mock("pg", () => ({
  Pool: class {
    constructor(config: unknown) {
      poolConfig.current = config;
    }
    query = query;
    end = poolEnd;
  },
}));

import { closeProvisioningRouting, lookupTenantIdByContextId } from "./routing";

describe("lookupTenantIdByContextId", () => {
  beforeEach(() => {
    vi.stubEnv("PROVISIONING_DATABASE_URL", "postgresql://readonly@localhost:5432/provisioning");
    query.mockReset();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await closeProvisioningRouting();
  });

  it("queries grants by context id with a small read-only pool", async () => {
    query.mockResolvedValue({ rows: [{ tenant_id: "42" }] });
    await expect(lookupTenantIdByContextId("ctx-1")).resolves.toBe("42");
    expect(query).toHaveBeenCalledWith(
      "SELECT tenant_id FROM grants WHERE lti_context_id = $1 AND tenant_id IS NOT NULL",
      ["ctx-1"],
    );
    expect(poolConfig.current).toMatchObject({
      max: 2,
      connectionTimeoutMillis: 3000,
      statement_timeout: 3000,
      connectionString: "postgresql://readonly@localhost:5432/provisioning",
    });
  });

  it("returns null when the course is unmapped", async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(lookupTenantIdByContextId("ctx-1")).resolves.toBeNull();
  });

  it("short-circuits an empty context id without querying", async () => {
    await expect(lookupTenantIdByContextId("")).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it("fails as misconfigured without a provisioning database url", async () => {
    vi.stubEnv("PROVISIONING_DATABASE_URL", "");
    await closeProvisioningRouting();
    await expect(lookupTenantIdByContextId("ctx-1")).rejects.toMatchObject({
      code: "lti_misconfigured",
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("maps database failures to lti_provider_unavailable", async () => {
    query.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(lookupTenantIdByContextId("ctx-1")).rejects.toMatchObject({
      code: "lti_provider_unavailable",
    });
  });

  it("maps non-error rejections to lti_provider_unavailable", async () => {
    query.mockRejectedValue("boom");
    await expect(lookupTenantIdByContextId("ctx-1")).rejects.toMatchObject({
      code: "lti_provider_unavailable",
    });
  });

  it("rebuilds the pool after close", async () => {
    query.mockResolvedValue({ rows: [{ tenant_id: "7" }] });
    await closeProvisioningRouting();
    expect(poolEnd).toHaveBeenCalled();
    await expect(lookupTenantIdByContextId("ctx-2")).resolves.toBe("7");
    expect(poolConfig.current).toMatchObject({
      connectionString: "postgresql://readonly@localhost:5432/provisioning",
    });
  });
});
