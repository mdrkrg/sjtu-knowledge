import { configuredOrigin } from "./origin";

/**
 * Origin validation for state-changing portal routes. SameSite=None (Canvas
 * iframe support) removes the cookie's built-in CSRF protection, so every
 * non-GET API route must verify the browser-supplied Origin against the
 * configured public origin. The LTI entry routes are exempt by design: the
 * OIDC login initiation and the launch form_post arrive as cross-site POSTs
 * from Canvas and carry their own protection (pinned iss/client_id, signed
 * id_token, state and nonce).
 */

const SAFE_METHODS: Record<string, true> = {
  GET: true,
  HEAD: true,
  OPTIONS: true,
};

export function portalCsrfRejection(request: Request): Response | null {
  if (SAFE_METHODS[request.method.toUpperCase()]) return null;
  const origin = request.headers.get("origin");
  if (origin && origin === configuredOrigin().origin) return null;
  return Response.json({ error: "ORIGIN_REJECTED" }, { status: 403 });
}
