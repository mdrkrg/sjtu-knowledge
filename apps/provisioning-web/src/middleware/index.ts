import { createMiddleware } from "@solidjs/start/middleware";
import { frameAncestorsDirective } from "@/server/auth/lti/config";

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

export default createMiddleware({
  onBeforeResponse: (event) => {
    applyFrameAncestors(event.response.headers);
  },
});
