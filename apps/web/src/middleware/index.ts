import { createMiddleware } from "@solidjs/start/middleware";
import { stripAppPath } from "@/lib/app-path";
import { enterLogContext, logger, runWithLogContext } from "@/server/logging";
import { normalizeApiRoute, requestLogLevel } from "@/server/request-logging";

interface RequestLogLocals {
  requestId?: string;
  requestStartedAt?: number;
}
interface NativeResponseEvent {
  node?: { res?: { statusCode?: number } };
}

/**
 * Responses built by route handlers accept header writes; responses obtained
 * from `fetch` keep immutable headers and have to be rebuilt instead.
 */
function withHeaders(response: Response, entries: Record<string, string>): Response {
  const pairs = Object.entries(entries).filter(([, value]) => value.length > 0);
  if (pairs.length === 0) return response;
  try {
    for (const [name, value] of pairs) response.headers.set(name, value);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    for (const [name, value] of pairs) headers.set(name, value);
    return new Response(response.body, {
      headers,
      status: response.status,
      statusText: response.statusText,
    });
  }
}

export default createMiddleware({
  onRequest: (event) => {
    const pathname = stripAppPath(new URL(event.request.url).pathname);
    if (!pathname.startsWith("/api/")) return;
    const requestId = crypto.randomUUID();
    const locals = event.locals as RequestLogLocals;
    locals.requestId = requestId;
    locals.requestStartedAt = performance.now();
    event.response.headers.set("X-Request-ID", requestId);
    enterLogContext({ request_id: requestId });
  },
  onBeforeResponse: (event, response) => {
    const pathname = stripAppPath(new URL(event.request.url).pathname);
    if (!pathname.startsWith("/api/")) return;
    const locals = event.locals as RequestLogLocals;
    const requestId = locals.requestId ?? crypto.randomUUID();
    event.response.headers.set("X-Request-ID", requestId);
    const returnedResponse = response.body instanceof Response ? response.body : undefined;
    const webStatus = returnedResponse?.status;
    const nativeStatus = (event.nativeEvent as NativeResponseEvent).node?.res?.statusCode;
    const status = webStatus ?? nativeStatus ?? event.response.status ?? 200;
    runWithLogContext({ request_id: requestId }, () => {
      logger[requestLogLevel(status)]("request.completed", {
        method: event.request.method,
        route: normalizeApiRoute(pathname),
        status,
        duration_ms: Math.max(
          0,
          performance.now() - (locals.requestStartedAt ?? performance.now()),
        ),
        user_agent: event.request.headers.get("user-agent")?.slice(0, 512),
      });
    });
    if (returnedResponse) return withHeaders(returnedResponse, { "X-Request-ID": requestId });
  },
});
