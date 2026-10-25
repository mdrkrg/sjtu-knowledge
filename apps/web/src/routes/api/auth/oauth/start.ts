import { requireCsrf } from "@/server/auth/csrf";
import { createOAuthAuthorization, getOAuthProviderConfig } from "@/server/auth/oauth-provider";
import { createOAuthTransaction, oauthTransactionCookie } from "@/server/auth/oauth-transaction";
import { authErrorResponse } from "@/server/auth/session";
import { publicAppUrl } from "@/server/public-url";
import { apiError } from "../_shared";

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    const config = await getOAuthProviderConfig();
    if (!config.enabled) {
      const response = apiError(403, "OAUTH_DISABLED", "Single sign-on is not enabled");
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const redirectUri = publicAppUrl("api/auth/oauth/callback");
    const authorization = await createOAuthAuthorization(redirectUri);
    const transaction = await createOAuthTransaction(authorization.state, authorization.nonce);
    return new Response(null, {
      status: 303,
      headers: {
        Location: authorization.authorizationUrl,
        "Set-Cookie": oauthTransactionCookie(transaction.token),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return authError;
    const response = apiError(
      502,
      "AUTH_PROVIDER_ERROR",
      "Authentication provider unavailable",
      true,
    );
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
