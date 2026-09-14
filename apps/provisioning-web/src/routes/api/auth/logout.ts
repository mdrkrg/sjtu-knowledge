import { portalCsrfRejection } from "@/server/auth/csrf";
import { clearPortalSessionCookie, deletePortalSession } from "@/server/auth/session";

export async function POST({ request }: { request: Request }): Promise<Response> {
  const rejected = portalCsrfRejection(request);
  if (rejected) return rejected;
  await deletePortalSession(request);
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/",
      "Set-Cookie": clearPortalSessionCookie(),
      "Cache-Control": "no-store",
    },
  });
}
