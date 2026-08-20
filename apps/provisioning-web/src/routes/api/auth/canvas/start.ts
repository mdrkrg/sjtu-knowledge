import { createCanvasAuthorization } from "@/server/auth/oauth";

export async function GET(): Promise<Response> {
  const authorization = await createCanvasAuthorization();
  return new Response(null, {
    status: 303,
    headers: { Location: authorization.url.href, "Cache-Control": "no-store" },
  });
}
