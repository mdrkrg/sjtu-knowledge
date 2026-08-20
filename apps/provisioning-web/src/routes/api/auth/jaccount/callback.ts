import { exchangeJAccountCode } from "@/server/auth/jaccount";
import { createPortalSession, portalSessionCookie } from "@/server/auth/session";

function cookieValue(request: Request, name: string): string | null {
  const entry = request.headers
    .get("cookie")
    ?.split(";")
    .find((value) => value.trim().startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.trim().slice(name.length + 1)) : null;
}

export async function GET({ request }: { request: Request }): Promise<Response> {
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (!state || state !== cookieValue(request, "jaccount_state") || !code)
    return Response.redirect("/", 303);
  try {
    const identity = await exchangeJAccountCode(code);
    const session = await createPortalSession(identity);
    const headers = new Headers({ Location: "/authorize", "Cache-Control": "no-store" });
    headers.append("Set-Cookie", portalSessionCookie(session.token));
    headers.append("Set-Cookie", "jaccount_state=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
    return new Response(null, { status: 303, headers });
  } catch {
    return Response.redirect("/?error=login_failed", 303);
  }
}
