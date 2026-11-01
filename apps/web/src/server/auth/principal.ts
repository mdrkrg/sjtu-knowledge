import type { TokenProvider } from "@sjtu-knowledge/weknora-sdk";
import type { AuthMethod } from "@/shared/contracts";
import { getWorkspaceServiceForPrincipal, type WeKnoraService } from "../weknora/client";
import { AppSessionTokenProvider, resolveAppSession } from "./session";

export interface RequestPrincipal {
  sessionId: string;
  userId: string;
  accessToken: string;
  refreshToken: string;
  authMethod: AuthMethod;
  expiresAt: string;
  absoluteExpiresAt: string;
  tokenProvider: TokenProvider;
}

export async function requirePrincipal(request: Request): Promise<RequestPrincipal> {
  const session = await resolveAppSession(request, {
    expectedSessionId: request.headers.get("X-App-Session-Id") ?? undefined,
  });
  return {
    sessionId: session.sessionId,
    userId: session.userId,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    authMethod: session.authMethod,
    expiresAt: session.expiresAt,
    absoluteExpiresAt: session.absoluteExpiresAt,
    tokenProvider: new AppSessionTokenProvider(session),
  };
}

export const resolvePrincipal = requirePrincipal;

export async function getPrincipalWorkspaceService(
  principal: RequestPrincipal,
  workspaceId: number,
): Promise<WeKnoraService> {
  return getWorkspaceServiceForPrincipal(principal, workspaceId);
}
