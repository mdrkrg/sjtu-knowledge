import { requireCsrf } from "@/server/auth/csrf";
import {
  authErrorResponse,
  clearAppSessionCookies,
  revokeAppSessions,
} from "@/server/auth/session";

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    await revokeAppSessions(request);
    const headers = new Headers();
    for (const cookie of clearAppSessionCookies()) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 204, headers });
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
