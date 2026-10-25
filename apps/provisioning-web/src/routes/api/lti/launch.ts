import { appPath } from "@/lib/app-path";
import { isLtiConfigured } from "@/server/auth/lti/config";
import { ltiErrorResponse, ltiUnavailableResponse, readBodyParams } from "@/server/auth/lti/http";
import {
  completeCanvasLaunch,
  LtiFlowError,
  portalIdentityFromLaunch,
} from "@/server/auth/lti/launch-flow";
import { getLtiRuntime } from "@/server/auth/lti/tool";
import { establishPortalSession } from "@/server/auth/session";
import { logger } from "@/server/logger";

/**
 * LTI 1.3 launch: Canvas form_posts the signed id_token and our state here.
 * On success the teacher gets a portal session (portal_sessions, keyed on the
 * email claim) and lands on the course center.
 */
export async function POST({ request }: { request: Request }): Promise<Response> {
  if (!isLtiConfigured()) return new Response(null, { status: 404 });
  const params = await readBodyParams(request);
  try {
    const runtime = await getLtiRuntime();
    const payload = await completeCanvasLaunch(
      runtime,
      params.get("id_token") ?? "",
      params.get("state") ?? "",
    );
    const identity = portalIdentityFromLaunch(payload);
    const { cookies } = await establishPortalSession(request, identity);
    const headers = new Headers({
      Location: appPath("courses"),
      "Cache-Control": "no-store",
    });
    for (const cookie of cookies) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 303, headers });
  } catch (error) {
    if (error instanceof LtiFlowError) {
      logger.warn({ err: error }, "lti.flow_rejected");
      return ltiErrorResponse(error);
    }
    logger.error({ err: error }, "lti.flow_failed");
    return ltiUnavailableResponse();
  }
}
