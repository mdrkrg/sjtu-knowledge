import { z } from "zod";
import { LtiHandoffError } from "./errors";

const redeemResponseSchema = z.object({
  user_id: z.string().min(1),
  context_id: z.string().nullish(),
  roles: z.unknown().optional(),
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
});

export interface LtiRedeemResult {
  userId: string;
  contextId: string | null;
  roles: string[];
  accessToken: string;
  refreshToken: string;
}

export interface LtiRedeemConfig {
  baseUrl: string;
  sharedSecret: string;
  fetch?: typeof globalThis.fetch;
}

function parseRoles(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === "string");
  } catch {
    return [];
  }
}

function redeemErrorFor(status: number, body: string): LtiHandoffError {
  if (status === 409) return new LtiHandoffError("lti_ticket_used");
  if (status === 410) return new LtiHandoffError("lti_invalid_ticket");
  if (status === 401 || status === 400) {
    return new LtiHandoffError("lti_misconfigured", `redeem rejected with ${status}`);
  }
  if (status === 403) {
    let code: unknown;
    try {
      code = (JSON.parse(body) as { code?: unknown }).code;
    } catch {
      code = undefined;
    }
    if (code === "no_workspace") return new LtiHandoffError("lti_no_workspace");
    if (typeof code === "string") {
      return new LtiHandoffError("lti_membership_missing", `redeem denied with code ${code}`);
    }
    return new LtiHandoffError("lti_membership_missing");
  }
  return new LtiHandoffError("lti_provider_unavailable", `redeem failed with ${status}`);
}

export async function redeemLtiTicket(
  ticket: string,
  config: LtiRedeemConfig,
): Promise<LtiRedeemResult> {
  if (!ticket) throw new LtiHandoffError("lti_invalid_ticket");
  let url: URL;
  try {
    url = new URL("lti/tickets/redeem", `${config.baseUrl.replace(/\/+$/, "")}/`);
  } catch {
    throw new LtiHandoffError("lti_misconfigured", "redeem base url invalid");
  }
  let response: Response;
  try {
    response = await (config.fetch ?? globalThis.fetch)(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.sharedSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ticket }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    throw new LtiHandoffError(
      "lti_provider_unavailable",
      `redeem request failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  if (!response.ok) {
    throw redeemErrorFor(response.status, (await response.text()).slice(0, 512));
  }
  const parsed = redeemResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new LtiHandoffError("lti_provider_unavailable", "redeem returned an invalid response");
  }
  return {
    userId: parsed.data.user_id,
    contextId: parsed.data.context_id || null,
    roles: parseRoles(parsed.data.roles),
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
  };
}
