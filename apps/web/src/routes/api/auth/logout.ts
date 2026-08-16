import { requireCsrf } from "@/server/auth/csrf";
import { authErrorResponse, clearAppSessionCookie, revokeAppSession } from "@/server/auth/session";

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    await revokeAppSession(request);
    return new Response(null, {
      status: 204,
      headers: { "Set-Cookie": clearAppSessionCookie() },
    });
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
