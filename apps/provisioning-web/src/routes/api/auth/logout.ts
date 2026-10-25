import { appPath } from "@/lib/app-path";
import { portalCsrfRejection } from "@/server/auth/csrf";
import { clearPortalSessionCookies, deletePortalSession } from "@/server/auth/session";

export async function POST({ request }: { request: Request }): Promise<Response> {
  const rejected = portalCsrfRejection(request);
  if (rejected) return rejected;
  await deletePortalSession(request);
  // The session may live in the CHIPS partition (Canvas iframe) or in the
  // unpartitioned jar (top-level OAuth login); clear both.
  const headers = new Headers({ Location: appPath("/"), "Cache-Control": "no-store" });
  for (const cookie of clearPortalSessionCookies()) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}
