import { configuredOrigin } from "@/server/auth/csrf";
import { ltiHandoffEnabled } from "@/server/auth/lti/config";
import { LTI_NO_STORE_HEADERS, LtiHandoffError, ltiErrorRedirect } from "@/server/auth/lti/errors";
import { consumeLtiTicket } from "@/server/auth/lti/handoff";
import { ltiHandoffConfirmPath, ltiProbePageHtml } from "@/server/auth/lti/probe";
import { establishAppSession } from "@/server/auth/session";
import { errorFields, logger } from "@/server/logging";

function singleTicket(url: URL): string | null {
  const tickets = url.searchParams.getAll("ticket");
  return tickets.length === 1 && tickets[0] ? tickets[0] : null;
}

export async function GET({ request }: { request: Request }): Promise<Response> {
  if (!ltiHandoffEnabled()) {
    return new Response(null, { status: 404, headers: LTI_NO_STORE_HEADERS });
  }
  const url = new URL(request.url);
  const ticket = singleTicket(url);
  if (!ticket) return ltiErrorRedirect("lti_invalid_ticket");

  if (url.searchParams.get("confirm") !== "1") {
    return new Response(ltiProbePageHtml(ltiHandoffConfirmPath(ticket)), {
      headers: { ...LTI_NO_STORE_HEADERS, "Content-Type": "text/html; charset=utf-8" },
    });
  }

  try {
    const identity = await consumeLtiTicket(ticket);
    const { cookies } = await establishAppSession(request, {
      userId: identity.userId,
      accessToken: identity.accessToken,
      refreshToken: identity.refreshToken,
      authMethod: "lti",
    });
    const headers = new Headers({
      Location: new URL("/", configuredOrigin()).href,
      ...LTI_NO_STORE_HEADERS,
    });
    for (const cookie of cookies) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 303, headers });
  } catch (error) {
    if (error instanceof LtiHandoffError) {
      logger.warn("lti.handoff_failed", {
        lti_error_code: error.code,
        detail: error.message,
        ...errorFields(error, error.code, error.code === "lti_provider_unavailable"),
        failure_stage: "lti_handoff",
      });
      return ltiErrorRedirect(error.code);
    }
    logger.error("lti.handoff_failed", {
      lti_error_code: "lti_provider_unavailable",
      detail: error instanceof Error ? error.message : String(error),
      ...errorFields(error, "lti_provider_unavailable", true),
      failure_stage: "lti_handoff",
    });
    return ltiErrorRedirect("lti_provider_unavailable");
  }
}
