import {
  type TokenProvider,
  WeKnoraApiError,
  WeKnoraAuthError,
  WeKnoraSession,
  WeKnoraWorkspaceMismatchError,
} from "@sjtu-knowledge/weknora-sdk";
import { ltiHandoffSecret } from "./config";
import { LtiHandoffError } from "./errors";
import { redeemLtiTicket } from "./redeem";
import { lookupTenantIdByContextId } from "./routing";

class RedeemedTokenStore implements TokenProvider {
  constructor(
    private accessToken: string,
    private refreshToken: string,
  ) {}

  async getAccessToken(): Promise<string | null> {
    return this.accessToken;
  }

  async getRefreshToken(): Promise<string | null> {
    return this.refreshToken;
  }

  async setTokens(accessToken: string, refreshToken: string): Promise<void> {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
  }

  async clear(): Promise<void> {
    this.accessToken = "";
    this.refreshToken = "";
  }
}

export interface LtiHandoffIdentity {
  userId: string;
  accessToken: string;
  refreshToken: string;
}

function weKnoraBaseUrl(): URL {
  const value = process.env.WEKNORA_BASE_URL;
  if (!value) throw new LtiHandoffError("lti_misconfigured", "WEKNORA_BASE_URL must be configured");
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new LtiHandoffError("lti_misconfigured", "WEKNORA_BASE_URL must use HTTP or HTTPS");
  }
  return url;
}

async function switchToCourseTenant(
  baseUrl: string,
  tenantId: string,
  accessToken: string,
  refreshToken: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  const workspaceId = Number(tenantId);
  if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0) {
    throw new LtiHandoffError("lti_course_unmapped", "routed tenant id is not a workspace id");
  }
  const tokenStore = new RedeemedTokenStore(accessToken, refreshToken);
  const session = new WeKnoraSession({ baseUrl, tokenStore });
  try {
    await session.switchWorkspace(workspaceId, refreshToken);
  } catch (error) {
    if (error instanceof WeKnoraApiError && error.status === 403) {
      throw new LtiHandoffError("lti_membership_missing");
    }
    if (error instanceof WeKnoraWorkspaceMismatchError) {
      throw new LtiHandoffError("lti_membership_missing");
    }
    if (error instanceof WeKnoraAuthError || error instanceof WeKnoraApiError) {
      throw new LtiHandoffError(
        "lti_provider_unavailable",
        `workspace switch failed: ${error.message}`,
      );
    }
    throw error;
  }
  const switchedAccess = await tokenStore.getAccessToken();
  const switchedRefresh = await tokenStore.getRefreshToken();
  if (!switchedAccess || !switchedRefresh) {
    throw new LtiHandoffError("lti_provider_unavailable", "workspace switch lost tokens");
  }
  return { accessToken: switchedAccess, refreshToken: switchedRefresh };
}

export async function consumeLtiTicket(ticket: string): Promise<LtiHandoffIdentity> {
  const baseUrl = weKnoraBaseUrl().href;
  const redeemed = await redeemLtiTicket(ticket, {
    baseUrl,
    sharedSecret: ltiHandoffSecret(),
  });
  const identity: LtiHandoffIdentity = {
    userId: redeemed.userId,
    accessToken: redeemed.accessToken,
    refreshToken: redeemed.refreshToken,
  };
  if (!redeemed.contextId) return identity;
  const tenantId = await lookupTenantIdByContextId(redeemed.contextId);
  if (!tenantId) throw new LtiHandoffError("lti_course_unmapped");
  const switched = await switchToCourseTenant(
    baseUrl,
    tenantId,
    identity.accessToken,
    identity.refreshToken,
  );
  return { ...identity, accessToken: switched.accessToken, refreshToken: switched.refreshToken };
}
