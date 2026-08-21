import { eq } from "drizzle-orm";
import { encryptCredential } from "@/server/auth/credential-vault";
import { consumeCanvasAuthorization } from "@/server/auth/oauth";
import { configuredOrigin } from "@/server/auth/origin";
import { createPortalSession, portalSessionCookie } from "@/server/auth/session";
import { exchangeCanvasCode, getCanvasTeacherProfile } from "@/server/canvas/client";
import { getDatabase } from "@/server/db/client";
import { PortalAdminRepository } from "@/server/db/portal-repositories";
import { portalOauthTransactions } from "@/server/db/schema";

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
  if (!state || !code) return redirect("/?error=invalid_callback");
  const transaction = await consumeCanvasAuthorization(state);
  if (!transaction) return redirect("/?error=expired_callback");
  try {
    const redirectUri = new URL("/api/auth/canvas/callback", configuredOrigin()).href;
    const token = await exchangeCanvasCode(code, redirectUri);
    const profile = await getCanvasTeacherProfile(token.accessToken);
    const session = await createPortalSession({
      canvasUserId: String(profile.id),
      email: profile.primaryEmail,
      displayName: profile.displayName,
    });
    await getDatabase()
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
      .where(eq(portalOauthTransactions.id, transaction.id));
    const admins = new PortalAdminRepository();
    await admins.bootstrapAdmins(process.env.OPS_EMAIL_WHITELIST);
    const isAdmin = await admins.isAdmin(profile.primaryEmail);
    console.info("[DEBUG-provisioning-canvas-identity]", {
      canvasUserId: String(profile.id),
      email: profile.primaryEmail,
      displayName: profile.displayName,
      isAdmin,
    });
    const location = transaction.intendedCourseId
      ? `/courses?authorize=${transaction.intendedCourseId}#course-${transaction.intendedCourseId}`
      : "/courses";
    const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
    headers.append("Set-Cookie", portalSessionCookie(session.token));
    return new Response(null, { status: 303, headers });
  } catch {
    return redirect("/?error=canvas_login_failed");
  }
}
