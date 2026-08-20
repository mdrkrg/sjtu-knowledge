import { eq } from "drizzle-orm";
import { encryptCredential } from "@/server/auth/credential-vault";
import { consumeCanvasAuthorization } from "@/server/auth/oauth";
import { configuredOrigin } from "@/server/auth/origin";
import { resolvePortalSession } from "@/server/auth/session";
import { exchangeCanvasCode, getCanvasTeacherProfile } from "@/server/canvas/client";
import { getDatabase } from "@/server/db/client";
import { portalOauthTransactions } from "@/server/db/schema";

export async function GET({ request }: { request: Request }): Promise<Response> {
  const requestUrl = new URL(request.url);
  const state = requestUrl.searchParams.get("state");
  const code = requestUrl.searchParams.get("code");
  if (!state || !code) return Response.redirect("/authorize?error=invalid_callback", 303);
  const transaction = await consumeCanvasAuthorization(state);
  if (!transaction) return Response.redirect("/authorize?error=expired_callback", 303);
  const session = await resolvePortalSession(request);
  if (!session || session.id !== transaction.sessionId || session.email !== transaction.email)
    return Response.redirect("/authorize?error=session_mismatch", 303);
  try {
    const redirectUri = new URL("/api/auth/canvas/callback", configuredOrigin()).href;
    const token = await exchangeCanvasCode(code, redirectUri);
    const profile = await getCanvasTeacherProfile(token.accessToken);
    if (profile.primaryEmail !== session.email) throw new Error("Canvas identity mismatch");
    await getDatabase()
      .update(portalOauthTransactions)
      .set({
        encryptedAccessToken: encryptCredential(token.accessToken),
        encryptedRefreshToken: encryptCredential(token.refreshToken),
        canvasUserId: String(profile.id),
        authorizedAt: new Date(),
      })
      .where(eq(portalOauthTransactions.id, transaction.id));
    return new Response(null, { status: 303, headers: { Location: "/authorize" } });
  } catch {
    return Response.redirect("/authorize?error=canvas_login_failed", 303);
  }
}
