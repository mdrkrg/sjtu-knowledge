import { eq } from "drizzle-orm";
import { appPath } from "@/lib/app-path";
import { encryptCredential } from "@/server/auth/credential-vault";
import { canvasOAuthRedirectUri, consumeCanvasAuthorization } from "@/server/auth/oauth";
import {
  establishPortalSession,
  normalizePortalEmail,
  resolvePortalSessionOutcome,
} from "@/server/auth/session";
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

/**
 * Give up on a consumed transaction without storing the exchanged credential:
 * clear any token columns and mark it completed so it cannot be picked up as
 * a temporary credential later.
 */
async function abandonTransaction(transactionId: string): Promise<void> {
  await getDatabase()
    .update(portalOauthTransactions)
    .set({
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      completedAt: new Date(),
    })
    .where(eq(portalOauthTransactions.id, transactionId));
}

/**
 * Canvas OAuth callback: credential collection, not login. The teacher's
 * portal identity is established solely by the LTI launch; here the freshly
 * exchanged Canvas tokens are bound to the portal session the request already
 * carries (matched on canvas user id and email). Only a request with no
 * session cookie at all falls back to a first-party top-level session, which
 * keeps Safari/Firefox users without an LTI iframe session reachable.
 */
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
        ? appPath("?error=canvas_access_denied")
        : appPath("?error=canvas_authorization_error"),
    );
  }
  if (!state || !code) return redirect(appPath("?error=invalid_callback"));
  const transaction = await consumeCanvasAuthorization(state);
  if (!transaction) return redirect(appPath("?error=expired_callback"));
  try {
    const redirectUri = canvasOAuthRedirectUri();
    const token = await exchangeCanvasCode(code, redirectUri);
    logger.info({ expiresAt: token.expiresAt?.toISOString() ?? null }, "oauth.token_exchanged");
    const profile = await getCanvasTeacherProfile(token.accessToken);
    logger.debug({ canvasUserId: String(profile.id) }, "oauth.profile_loaded");
    const canvasUserId = String(profile.id);
    const email = normalizePortalEmail(profile.primaryEmail);
    const outcome = await resolvePortalSessionOutcome(request);
    if (outcome.status === "missing" && outcome.reason !== "no_cookie") {
      // A session cookie was sent but cannot be trusted (unknown, expired or
      // ambiguous). Binding the credential to a guess would cross identities,
      // so fail closed instead of treating this as the cookie-less escape.
      logger.warn(
        { transactionId: transaction.id, reason: outcome.reason },
        "oauth.portal_session_unresolvable",
      );
      await abandonTransaction(transaction.id);
      return redirect(appPath("?error=session_required"));
    }
    let sessionId: string;
    let cookies: string[] = [];
    let boundToExistingSession = true;
    if (outcome.status === "resolved") {
      const identity = outcome.identity;
      if (identity.canvasUserId !== canvasUserId || identity.email !== email) {
        logger.warn(
          {
            transactionId: transaction.id,
            sessionId: identity.id,
            sessionCanvasUserId: identity.canvasUserId,
            canvasUserId,
          },
          "oauth.identity_mismatch",
        );
        await abandonTransaction(transaction.id);
        return redirect(appPath("?error=canvas_identity_mismatch"));
      }
      sessionId = identity.id;
    } else {
      // No portal cookie at all: the first-party escape hatch. This is the
      // only path that still establishes a session from the OAuth callback
      // and the only one that may write cookies.
      const established = await establishPortalSession(
        request,
        {
          canvasUserId,
          email: profile.primaryEmail,
          displayName: profile.displayName,
          sisUserId: profile.sisUserId,
        },
        { partitioned: false },
      );
      sessionId = established.session.id;
      cookies = established.cookies;
      boundToExistingSession = false;
    }
    const linked = await getDatabase()
      .update(portalOauthTransactions)
      .set({
        sessionId,
        canvasUserId,
        email,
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
    logger.info(
      { transactionId: transaction.id, sessionId, boundToExistingSession },
      "oauth.transaction_linked",
    );
    const admins = new PortalAdminRepository();
    await admins.bootstrapAdmins(process.env.OPS_EMAIL_WHITELIST);
    const location = transaction.intendedCourseId
      ? appPath(
          `courses?authorize=${transaction.intendedCourseId}#course-${transaction.intendedCourseId}`,
        )
      : appPath("courses");
    const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
    for (const cookie of cookies) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 303, headers });
  } catch (error) {
    logger.error({ err: error }, "oauth.login_failed");
    return redirect(appPath("?error=canvas_login_failed"));
  }
}
