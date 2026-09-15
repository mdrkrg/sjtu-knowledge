import { portalCsrfRejection } from "@/server/auth/csrf";
import { clearPortalSessionCookie, deletePortalSession } from "@/server/auth/session";

export async function POST({ request }: { request: Request }): Promise<Response> {
  const rejected = portalCsrfRejection(request);
  if (rejected) return rejected;
  await deletePortalSession(request);
  // The session may live in the CHIPS partition (Canvas iframe) or in the
  // unpartitioned jar (top-level OAuth login); clear both.
  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", clearPortalSessionCookie());
  headers.append("Set-Cookie", clearPortalSessionCookie({ partitioned: false }));
  return new Response(null, { status: 303, headers });
}
