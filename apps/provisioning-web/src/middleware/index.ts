import { createMiddleware } from "@solidjs/start/middleware";
import { stripAppPath } from "@/lib/app-path";
import { frameAncestorsDirective } from "@/server/auth/lti/config";
import { logger } from "@/server/logger";
import { normalizeApiRoute, requestLogLevel } from "@/server/request-logging";

/**
 * Sets the CSP frame-ancestors header that allows Canvas to frame the portal.
 * The portal renders inside a Canvas iframe, so responses carry
 * Content-Security-Policy: frame-ancestors restricted to the platform origin.
 * A reverse proxy must not add X-Frame-Options: DENY on top (browsers enforce
 * both headers, which would block the embedding).
 */
export function applyFrameAncestors(headers: Headers): void {
  const directive = frameAncestorsDirective();
  if (directive) {
    headers.set("Content-Security-Policy", `frame-ancestors ${directive}`);
  }
}

interface RequestLogLocals {
  requestId?: string;
  requestStartedAt?: number;
}
interface NativeResponseEvent {
  node?: { res?: { statusCode?: number } };
}

function responseWithHeaders(response: Response, headers: Headers): Response {
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

function logRequest(level: "info" | "warn" | "error", fields: Record<string, unknown>): void {
  if (level === "error") {
    logger.error(fields, "request.completed");
  } else if (level === "warn") {
    logger.warn(fields, "request.completed");
  } else {
    logger.info(fields, "request.completed");
  }
}

export default createMiddleware({
  onRequest: (event) => {
    const pathname = stripAppPath(new URL(event.request.url).pathname);
    if (!pathname.startsWith("/api/")) return;
    const locals = event.locals as RequestLogLocals;
    locals.requestId = crypto.randomUUID();
    locals.requestStartedAt = performance.now();
    event.response.headers.set("X-Request-ID", locals.requestId);
  },
  onBeforeResponse: (event, response) => {
    applyFrameAncestors(event.response.headers);
    const returnedResponse = response.body instanceof Response ? response.body : undefined;
    const returnedHeaders = returnedResponse ? new Headers(returnedResponse.headers) : undefined;
    const contentSecurityPolicy = event.response.headers.get("Content-Security-Policy");
    if (contentSecurityPolicy)
      returnedHeaders?.set("Content-Security-Policy", contentSecurityPolicy);
    const pathname = stripAppPath(new URL(event.request.url).pathname);
    if (!pathname.startsWith("/api/")) {
      if (returnedResponse && returnedHeaders && contentSecurityPolicy)
        return responseWithHeaders(returnedResponse, returnedHeaders);
      return;
    }
    const locals = event.locals as RequestLogLocals;
    const requestId = locals.requestId ?? crypto.randomUUID();
    event.response.headers.set("X-Request-ID", requestId);
    returnedHeaders?.set("X-Request-ID", requestId);
    const webStatus = returnedResponse?.status;
    const nativeStatus = (event.nativeEvent as NativeResponseEvent).node?.res?.statusCode;
    const status = webStatus ?? nativeStatus ?? event.response.status ?? 200;
    logRequest(requestLogLevel(status), {
      request_id: requestId,
      method: event.request.method,
      route: normalizeApiRoute(pathname),
      status,
      duration_ms: Math.max(0, performance.now() - (locals.requestStartedAt ?? performance.now())),
      user_agent: event.request.headers.get("user-agent")?.slice(0, 512),
    });
    if (returnedResponse && returnedHeaders)
      return responseWithHeaders(returnedResponse, returnedHeaders);
  },
});
