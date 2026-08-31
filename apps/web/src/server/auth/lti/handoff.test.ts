import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  redeem: vi.fn(),
  lookup: vi.fn(),
  switchWorkspace: vi.fn(),
}));

vi.mock("./redeem", () => ({ redeemLtiTicket: fixture.redeem }));
vi.mock("./routing", () => ({ lookupTenantIdByContextId: fixture.lookup }));
vi.mock("@sjtu-knowledge/weknora-sdk", () => ({
  WeKnoraApiError: class extends Error {
    constructor(
      public message: string,
      public status: number,
    ) {
      super(message);
    }
  },
  WeKnoraAuthError: class extends Error {},
  WeKnoraWorkspaceMismatchError: class extends Error {},
  WeKnoraSession: class {
    constructor(
      public config: {
        tokenStore: { setTokens: (accessToken: string, refreshToken: string) => Promise<void> };
      },
    ) {}
    switchWorkspace = (workspaceId: number, refreshToken: string | undefined) =>
      fixture.switchWorkspace(workspaceId, refreshToken, this.config);
  },
}));

import { WeKnoraApiError } from "@sjtu-knowledge/weknora-sdk";
import { LtiHandoffError } from "./errors";
import { consumeLtiTicket } from "./handoff";

const redeemed = (overrides: Record<string, unknown> = {}) => ({
  userId: "user-1",
  contextId: null,
  roles: [],
  accessToken: "access-1",
  refreshToken: "refresh-1",
  ...overrides,
});

describe("consumeLtiTicket", () => {
  beforeEach(() => {
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "secret-1");
    fixture.switchWorkspace.mockImplementation(
      async (
        _workspaceId: number,
        _refreshToken: string | undefined,
        config: { tokenStore: { setTokens: (a: string, b: string) => Promise<void> } },
      ) => {
        await config.tokenStore.setTokens("switched-access", "switched-refresh");
      },
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("redeems and logs into the default tenant without a course context", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockResolvedValue(redeemed());
    await expect(consumeLtiTicket("ticket-1")).resolves.toEqual({
      userId: "user-1",
      accessToken: "access-1",
      refreshToken: "refresh-1",
    });
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.switchWorkspace).not.toHaveBeenCalled();
  });

  it("re-signs onto the routed course tenant", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockResolvedValue(redeemed({ contextId: "ctx-1" }));
    fixture.lookup.mockResolvedValue("42");
    await expect(consumeLtiTicket("ticket-1")).resolves.toEqual({
      userId: "user-1",
      accessToken: "switched-access",
      refreshToken: "switched-refresh",
    });
    expect(fixture.lookup).toHaveBeenCalledWith("ctx-1");
    expect(fixture.switchWorkspace).toHaveBeenCalledWith(
      42,
      "refresh-1",
      expect.objectContaining({ tokenStore: expect.anything() }),
    );
  });

  it("fails as unmapped when the course has no tenant", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockResolvedValue(redeemed({ contextId: "ctx-1" }));
    fixture.lookup.mockResolvedValue(null);
    await expect(consumeLtiTicket("ticket-1")).rejects.toMatchObject({
      code: "lti_course_unmapped",
    });
    expect(fixture.switchWorkspace).not.toHaveBeenCalled();
  });

  it("fails as unmapped when the routed tenant id is not a workspace id", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockResolvedValue(redeemed({ contextId: "ctx-1" }));
    fixture.lookup.mockResolvedValue("not-a-number");
    await expect(consumeLtiTicket("ticket-1")).rejects.toMatchObject({
      code: "lti_course_unmapped",
    });
    expect(fixture.switchWorkspace).not.toHaveBeenCalled();
  });

  it("maps a 403 workspace rejection to missing membership", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockResolvedValue(redeemed({ contextId: "ctx-1" }));
    fixture.lookup.mockResolvedValue("42");
    fixture.switchWorkspace.mockRejectedValueOnce(new WeKnoraApiError("forbidden", 403));
    await expect(consumeLtiTicket("ticket-1")).rejects.toMatchObject({
      code: "lti_membership_missing",
    });
  });

  it("maps switch verification failure to missing membership", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockResolvedValue(redeemed({ contextId: "ctx-1" }));
    fixture.lookup.mockResolvedValue("42");
    const { WeKnoraWorkspaceMismatchError } = await import("@sjtu-knowledge/weknora-sdk");
    fixture.switchWorkspace.mockRejectedValueOnce(
      new WeKnoraWorkspaceMismatchError("Workspace switch verification failed: 42"),
    );
    await expect(consumeLtiTicket("ticket-1")).rejects.toMatchObject({
      code: "lti_membership_missing",
    });
  });

  it("maps other auth switch failures to provider unavailability", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockResolvedValue(redeemed({ contextId: "ctx-1" }));
    fixture.lookup.mockResolvedValue("42");
    const { WeKnoraAuthError } = await import("@sjtu-knowledge/weknora-sdk");
    fixture.switchWorkspace.mockRejectedValueOnce(
      new WeKnoraAuthError("Workspace switch did not return tokens"),
    );
    await expect(consumeLtiTicket("ticket-1")).rejects.toMatchObject({
      code: "lti_provider_unavailable",
    });
  });

  it("maps other workspace switch rejections to provider unavailability", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockResolvedValue(redeemed({ contextId: "ctx-1" }));
    fixture.lookup.mockResolvedValue("42");
    fixture.switchWorkspace.mockRejectedValueOnce(new WeKnoraApiError("server error", 500));
    await expect(consumeLtiTicket("ticket-1")).rejects.toMatchObject({
      code: "lti_provider_unavailable",
    });
  });

  it("fails as misconfigured without a WeKnora base url", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "");
    await expect(consumeLtiTicket("ticket-1")).rejects.toMatchObject({
      code: "lti_misconfigured",
    });
    expect(fixture.redeem).not.toHaveBeenCalled();
  });

  it("propagates redeem failures untouched", async () => {
    vi.stubEnv("WEKNORA_BASE_URL", "https://weknora.test");
    fixture.redeem.mockRejectedValue(new LtiHandoffError("lti_ticket_used"));
    await expect(consumeLtiTicket("ticket-1")).rejects.toMatchObject({
      code: "lti_ticket_used",
    });
  });
});
