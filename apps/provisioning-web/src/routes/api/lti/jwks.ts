import { isLtiConfigured } from "@/server/auth/lti/config";
import { ltiUnavailableResponse } from "@/server/auth/lti/http";
import { getLtiRuntime } from "@/server/auth/lti/tool";
import { logger } from "@/server/logger";

/**
 * The tool's public keys. The Canvas developer key is configured with a
 * static public JWK, so this endpoint is diagnostics/key-rotation support
 * rather than a launch dependency.
 */
export async function GET(): Promise<Response> {
  if (!isLtiConfigured()) return new Response(null, { status: 404 });
  try {
    const runtime = await getLtiRuntime();
    const jwks = await runtime.tool.getJWKS();
    return Response.json(jwks, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logger.error({ err: error }, "lti.jwks_failed");
    return ltiUnavailableResponse();
  }
}
