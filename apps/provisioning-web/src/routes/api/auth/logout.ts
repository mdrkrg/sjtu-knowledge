import { clearPortalSessionCookie, deletePortalSession } from "@/server/auth/session";

export async function POST({ request }: { request: Request }): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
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
