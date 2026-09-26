import { configuredOrigin } from "@/server/auth/csrf";
import {
  authenticateOAuthPayload,
  type OAuthAuthenticatedIdentity,
  OAuthProviderResponseError,
  type OAuthProviderResult,
  relayOAuthCallback,
} from "@/server/auth/oauth-provider";
import {
  clearOAuthTransactionCookie,
  consumeOAuthTransaction,
  OAuthTransactionError,
} from "@/server/auth/oauth-transaction";
import { establishAppSession } from "@/server/auth/session";
import { createRequestWeKnoraManager, type WeKnoraPrincipal } from "@/server/weknora/client";

type OAuthErrorCode =
  | "oauth_cancelled"
  | "oauth_invalid_state"
  | "oauth_expired"
  | "oauth_provider_unavailable"
  | "oauth_invalid_response"
  | "oauth_login_failed";

function redirectHeaders(location: string): Headers {
  const headers = new Headers({
    Location: location,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  headers.append("Set-Cookie", clearOAuthTransactionCookie());
  return headers;
}

function errorRedirect(code: OAuthErrorCode): Response {
  const url = new URL("/", configuredOrigin());
  url.searchParams.set("oauth_error", code);
  return new Response(null, { status: 303, headers: redirectHeaders(url.href) });
}

function callbackValues(url: URL, key: string): string[] {
  return url.searchParams.getAll(key).map((value) => value.trim());
}

export async function GET({ request }: { request: Request }): Promise<Response> {
  const callbackUrl = new URL(request.url);
  const states = callbackValues(callbackUrl, "state");
  if (states.length !== 1 || !states[0]) return errorRedirect("oauth_invalid_state");

  try {
    const transaction = await consumeOAuthTransaction(request, states[0]);
    const codes = callbackValues(callbackUrl, "code");
    const errors = callbackValues(callbackUrl, "error");
    const descriptions = callbackValues(callbackUrl, "error_description");
    if (errors.length === 1 && errors[0] && codes.length === 0 && descriptions.length <= 1) {
      return errorRedirect(
        errors[0] === "access_denied" ? "oauth_cancelled" : "oauth_login_failed",
      );
    }
    if (
      codes.length !== 1 ||
      !codes[0] ||
      errors.length > 0 ||
      descriptions.length > 0 ||
      callbackUrl.searchParams.getAll("state").length !== 1
    )
      return errorRedirect("oauth_invalid_response");

    let providerResult: OAuthProviderResult;
    try {
      providerResult = await relayOAuthCallback(codes[0], transaction.state, transaction.nonce);
    } catch (error) {
      return errorRedirect(
        error instanceof OAuthProviderResponseError
          ? "oauth_invalid_response"
          : "oauth_provider_unavailable",
      );
    }
    if (providerResult.kind === "error") return errorRedirect("oauth_login_failed");

    let identity: OAuthAuthenticatedIdentity;
    try {
      identity = await authenticateOAuthPayload(providerResult.payload);
    } catch {
      return errorRedirect("oauth_login_failed");
    }
    const principal: WeKnoraPrincipal = {
      userId: identity.currentUser.user.id,
      sessionId: crypto.randomUUID(),
      tokenProvider: identity.tokenProvider,
    };
    try {
      await createRequestWeKnoraManager(principal).getWorkspaceDirectory();
    } catch {
      return errorRedirect("oauth_login_failed");
    }
    const { cookies } = await establishAppSession(request, {
      userId: identity.currentUser.user.id,
      accessToken: identity.accessToken,
      refreshToken: identity.refreshToken,
      authMethod: "oauth",
    });
    const headers = redirectHeaders(new URL("/", configuredOrigin()).href);
    for (const cookie of cookies) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 303, headers });
  } catch (error) {
    if (error instanceof OAuthTransactionError)
      return errorRedirect(error.reason === "expired" ? "oauth_expired" : "oauth_invalid_state");
    return errorRedirect("oauth_login_failed");
  }
}
