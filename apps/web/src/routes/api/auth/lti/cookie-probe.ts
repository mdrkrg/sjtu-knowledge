import { ltiHandoffEnabled } from "@/server/auth/lti/config";
import { LTI_NO_STORE_HEADERS } from "@/server/auth/lti/errors";
import { clearLtiProbeCookie, ltiProbeCookie, readLtiProbeCookie } from "@/server/auth/lti/probe";

export async function GET({ request }: { request: Request }): Promise<Response> {
  if (!ltiHandoffEnabled()) {
    return new Response(null, { status: 404, headers: LTI_NO_STORE_HEADERS });
  }
  if (readLtiProbeCookie(request)) {
    return Response.json(
      { supported: true },
      { headers: { ...LTI_NO_STORE_HEADERS, "Set-Cookie": clearLtiProbeCookie() } },
    );
  }
  return new Response(null, {
    status: 204,
    headers: { ...LTI_NO_STORE_HEADERS, "Set-Cookie": ltiProbeCookie() },
  });
}
