import { describe, expect, it } from "vitest";
import { LtiHandoffError } from "./errors";
import { type LtiRedeemResult, redeemLtiTicket } from "./redeem";

const config = {
  baseUrl: "https://weknora.test",
  sharedSecret: "secret-1",
};

const redeemBody = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    user_id: "user-1",
    context_id: "ctx-1",
    roles: ["urn:lti:role:ims/lis/learner"],
    access_token: "access-1",
    refresh_token: "refresh-1",
    ...overrides,
  });

function stubFetch(status: number, body: string, capture?: { url: URL; init: RequestInit }) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (capture) {
      capture.url = input instanceof URL ? input : new URL(String(input));
      capture.init = init ?? {};
    }
    return new Response(body, { status });
  };
}

async function redeemWith(
  status: number,
  body: string,
  overrides: Record<string, unknown> = {},
): Promise<LtiRedeemResult> {
  return redeemLtiTicket("ticket-1", { ...config, fetch: stubFetch(status, body), ...overrides });
}

describe("redeemLtiTicket", () => {
  it("posts the ticket with a bearer secret to the WeKnora redeem endpoint", async () => {
    const capture: { url: URL; init: RequestInit } = {} as never;
    const result = await redeemLtiTicket("ticket-1", {
      ...config,
      fetch: stubFetch(200, redeemBody(), capture),
    });
    expect(capture.url.href).toBe("https://weknora.test/lti/tickets/redeem");
    expect(capture.init.method).toBe("POST");
    expect(capture.init.headers).toMatchObject({ Authorization: "Bearer secret-1" });
    expect(capture.init.body).toBe(JSON.stringify({ ticket: "ticket-1" }));
    expect(result).toEqual({
      userId: "user-1",
      contextId: "ctx-1",
      roles: ["urn:lti:role:ims/lis/learner"],
      accessToken: "access-1",
      refreshToken: "refresh-1",
    });
  });

  it("tolerates a missing context and absent roles", async () => {
    const result = await redeemWith(200, redeemBody({ context_id: null, roles: undefined }));
    expect(result.contextId).toBeNull();
    expect(result.roles).toEqual([]);
  });

  it("normalizes an empty context id and an empty roles array", async () => {
    const result = await redeemWith(200, redeemBody({ context_id: "", roles: [] }));
    expect(result.contextId).toBeNull();
    expect(result.roles).toEqual([]);
  });

  it("rejects a legacy string roles payload", async () => {
    await expect(
      redeemWith(200, redeemBody({ roles: '["urn:lti:role:ims/lis/learner"]' })),
    ).rejects.toMatchObject({ code: "lti_provider_unavailable" });
  });

  it("maps replay and expiry to distinct codes", async () => {
    await expect(redeemWith(409, '{"error":"ticket already used"}')).rejects.toMatchObject({
      code: "lti_ticket_used",
    });
    await expect(redeemWith(410, '{"error":"ticket invalid or expired"}')).rejects.toMatchObject({
      code: "lti_invalid_ticket",
    });
  });

  it("maps configuration failures to lti_misconfigured", async () => {
    await expect(redeemWith(401, '{"error":"unauthorized"}')).rejects.toMatchObject({
      code: "lti_misconfigured",
    });
    await expect(redeemWith(400, '{"error":"invalid request"}')).rejects.toMatchObject({
      code: "lti_misconfigured",
    });
  });

  it("maps 403 no_workspace to its own code and other 403s to membership", async () => {
    await expect(redeemWith(403, '{"error":"…","code":"no_workspace"}')).rejects.toMatchObject({
      code: "lti_no_workspace",
    });
    await expect(redeemWith(403, '{"error":"…","code":"not_a_member"}')).rejects.toMatchObject({
      code: "lti_membership_missing",
    });
    await expect(redeemWith(403, "not json")).rejects.toMatchObject({
      code: "lti_membership_missing",
    });
    await expect(redeemWith(403, '{"code":7}')).rejects.toMatchObject({
      code: "lti_membership_missing",
    });
  });

  it("maps server and transport failures to lti_provider_unavailable", async () => {
    await expect(redeemWith(500, '{"error":"server error"}')).rejects.toBeInstanceOf(
      LtiHandoffError,
    );
    await expect(
      redeemLtiTicket("ticket-1", {
        ...config,
        fetch: async () => {
          throw new Error("connection refused");
        },
      }),
    ).rejects.toMatchObject({ code: "lti_provider_unavailable" });
  });

  it("rejects malformed success payloads", async () => {
    await expect(redeemWith(200, "not json")).rejects.toMatchObject({
      code: "lti_provider_unavailable",
    });
    await expect(redeemWith(200, redeemBody({ access_token: "" }))).rejects.toMatchObject({
      code: "lti_provider_unavailable",
    });
  });

  it("rejects an empty ticket without calling the provider", async () => {
    await expect(
      redeemLtiTicket("", { ...config, fetch: stubFetch(200, redeemBody()) }),
    ).rejects.toMatchObject({ code: "lti_invalid_ticket" });
  });
});
