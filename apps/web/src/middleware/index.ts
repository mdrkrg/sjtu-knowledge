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

function responseWithHeaders(response: Response, headers: Headers): Response {
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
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
    const returnedHeaders = returnedResponse ? new Headers(returnedResponse.headers) : undefined;
    returnedHeaders?.set("X-Request-ID", requestId);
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
    if (returnedResponse && returnedHeaders)
      return responseWithHeaders(returnedResponse, returnedHeaders);
  },
});
