import { eq } from "drizzle-orm";
import { encryptCredential } from "@/server/auth/credential-vault";
import { canvasOAuthRedirectUri, consumeCanvasAuthorization } from "@/server/auth/oauth";
import { establishPortalSession } from "@/server/auth/session";
import { exchangeCanvasCode, getCanvasTeacherProfile } from "@/server/canvas/client";
import { getDatabase } from "@/server/db/client";
import { PortalAdminRepository } from "@/server/db/portal-repositories";
import { portalOauthTransactions } from "@/server/db/schema";
import { logger } from "@/server/logger";

function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

export async function GET({ request }: { request: Request }): Promise<Response> {
  const requestUrl = new URL(request.url);
  const state = requestUrl.searchParams.get("state");
  const code = requestUrl.searchParams.get("code");
  const canvasError = requestUrl.searchParams.get("error");
  logger.info(
    {
      hasState: state !== null,
      hasCode: code !== null,
      error: canvasError,
      errorDescription: requestUrl.searchParams.get("error_description")?.slice(0, 512),
      queryKeys: [...requestUrl.searchParams.keys()],
    },
    "oauth.callback_received",
  );
  if (canvasError) {
    return redirect(
      canvasError === "access_denied"
        ? "/?error=canvas_access_denied"
        : "/?error=canvas_authorization_error",
    );
  }
  if (!state || !code) return redirect("/?error=invalid_callback");
  const transaction = await consumeCanvasAuthorization(state);
  if (!transaction) return redirect("/?error=expired_callback");
  try {
    const redirectUri = canvasOAuthRedirectUri();
    const token = await exchangeCanvasCode(code, redirectUri);
    logger.info({ expiresAt: token.expiresAt?.toISOString() ?? null }, "oauth.token_exchanged");
    const profile = await getCanvasTeacherProfile(token.accessToken);
    logger.debug({ canvasUserId: String(profile.id) }, "oauth.profile_loaded");
    const { session, cookies } = await establishPortalSession(
      request,
      {
        canvasUserId: String(profile.id),
        email: profile.primaryEmail,
        displayName: profile.displayName,
        sisUserId: profile.sisUserId,
      },
      { partitioned: false },
    );
    const linked = await getDatabase()
      .update(portalOauthTransactions)
      .set({
        sessionId: session.id,
        canvasUserId: String(profile.id),
        email: profile.primaryEmail,
        encryptedAccessToken: encryptCredential(token.accessToken),
        encryptedRefreshToken: encryptCredential(token.refreshToken),
        accessTokenExpiresAt: token.expiresAt,
        authorizedAt: new Date(),
      })
      .where(eq(portalOauthTransactions.id, transaction.id))
      .returning({ id: portalOauthTransactions.id });
    if (linked.length === 0) {
      logger.error({ transactionId: transaction.id }, "oauth.transaction_link_missing");
      throw new Error("OAuth transaction disappeared; refresh and retry");
    }
    logger.info({ transactionId: transaction.id }, "oauth.transaction_linked");
    const admins = new PortalAdminRepository();
    await admins.bootstrapAdmins(process.env.OPS_EMAIL_WHITELIST);
    const location = transaction.intendedCourseId
      ? `/courses?authorize=${transaction.intendedCourseId}#course-${transaction.intendedCourseId}`
      : "/courses";
    const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
    // Top-level navigation: store the session unpartitioned so the portal
    // document can read it back (see PortalSessionCookieOptions).
    for (const cookie of cookies) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 303, headers });
  } catch (error) {
    logger.error({ err: error }, "oauth.login_failed");
    return redirect("/?error=canvas_login_failed");
  }
}
