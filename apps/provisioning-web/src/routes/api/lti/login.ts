import { isLtiConfigured } from "@/server/auth/lti/config";
import { ltiErrorResponse, ltiUnavailableResponse, readBodyParams } from "@/server/auth/lti/http";
import { LtiFlowError, startCanvasLogin } from "@/server/auth/lti/launch-flow";
import { getLtiRuntime } from "@/server/auth/lti/tool";
import { logger } from "@/server/logger";

/**
 * OIDC third-party-initiated login. Canvas auto-submits a form POST from the
 * user navigation placement; GET with query parameters is also accepted
 * per the OIDC spec. Canvas builds before 2023-03-20 send the legacy
 * deployment_id field or none at all (canvas-lms 1da551863f8).
 */
async function initiateLogin(request: Request): Promise<Response> {
  if (!isLtiConfigured()) return new Response(null, { status: 404 });
  const params =
    request.method === "POST" ? await readBodyParams(request) : new URL(request.url).searchParams;
  const deploymentField = params.get("lti_deployment_id") ?? params.get("deployment_id") ?? "";
  try {
    const runtime = await getLtiRuntime();
    const authUrl = await startCanvasLogin(runtime, {
      iss: params.get("iss") ?? "",
      clientId: params.get("client_id") ?? "",
      loginHint: params.get("login_hint") ?? "",
      targetLinkUri: params.get("target_link_uri") ?? "",
      ltiMessageHint: params.get("lti_message_hint") ?? undefined,
      deploymentId: deploymentField.trim() === "" ? null : deploymentField.trim(),
    });
    return new Response(null, {
      status: 302,
      headers: { Location: authUrl, "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof LtiFlowError) {
      logger.warn({ err: error }, "lti.flow_rejected");
      return ltiErrorResponse(error);
    }
    logger.error({ err: error }, "lti.flow_failed");
    return ltiUnavailableResponse();
  }
}

export async function POST({ request }: { request: Request }): Promise<Response> {
  return initiateLogin(request);
}

export async function GET({ request }: { request: Request }): Promise<Response> {
  return initiateLogin(request);
}
