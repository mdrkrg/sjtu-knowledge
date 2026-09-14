import { createMiddleware } from "@solidjs/start/middleware";
import { frameAncestorsDirective } from "@/server/auth/lti/config";

/**
 * The portal renders inside a Canvas iframe, so responses carry
 * Content-Security-Policy: frame-ancestors restricted to the platform origin.
 * A reverse proxy must not add X-Frame-Options: DENY on top (browsers enforce
 * both headers, which would block the embedding).
 */
export default createMiddleware({
  onBeforeResponse: (event) => {
    const directive = frameAncestorsDirective();
    if (directive) {
      event.response.headers.set("Content-Security-Policy", `frame-ancestors ${directive}`);
    }
  },
});
