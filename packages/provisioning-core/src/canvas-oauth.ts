/**
 * Canvas OAuth scopes for the shared teacher credential. The portal and the
 * daemon consume the same durable token, so the requested set is the union of
 * both consumers' reads (teacher profile, course list, course detail,
 * enrollments) and is defined here once.
 */
export const DEFAULT_CANVAS_OAUTH_SCOPES: readonly string[] = [
  "url:GET|/api/v1/users/:user_id/profile",
  "url:GET|/api/v1/courses",
  "url:GET|/api/v1/courses/:id",
  "url:GET|/api/v1/courses/:course_id/enrollments",
];

/**
 * Parse the `CANVAS_OAUTH_SCOPES` comma-separated list, trimming entries and
 * dropping empties. A value that yields no scopes falls back to the shared
 * default.
 */
export function parseCanvasOauthScopes(
  raw: string | undefined,
  fallback: readonly string[] = DEFAULT_CANVAS_OAUTH_SCOPES,
): string[] {
  const scopes = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  return scopes.length > 0 ? scopes : [...fallback];
}

/** Canvas expects the authorization `scope` parameter space-delimited. */
export function formatCanvasOauthScopes(scopes: readonly string[]): string {
  return scopes.join(" ");
}
