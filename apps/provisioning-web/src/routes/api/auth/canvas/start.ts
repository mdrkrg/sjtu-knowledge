import { createCanvasAuthorization } from "@/server/auth/oauth";
import { resolvePortalSession } from "@/server/auth/session";

export async function GET({ request }: { request: Request }): Promise<Response> {
  const identity = await resolvePortalSession(request);
  if (!identity) return Response.redirect("/", 303);
  const authorization = await createCanvasAuthorization({ id: identity.id, email: identity.email });
  return new Response(null, {
    status: 303,
    headers: { Location: authorization.url.href, "Cache-Control": "no-store" },
  });
}
