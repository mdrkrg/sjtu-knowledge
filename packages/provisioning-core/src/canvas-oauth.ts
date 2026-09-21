/**
 * Canvas OAuth scopes for the shared teacher credential. The portal, the
 * daemon, and WeKnora's Canvas connector all consume the same durable token:
 * the daemon pushes it to WeKnora, which validates it with
 * `GET /api/v1/users/self` and then reads the course folder/file tree during
 * content sync. The requested set is therefore the union of every consumer's
 * reads (teacher profile, course list/detail, enrollments, and the Canvas
 * folders/files WeKnora syncs) and is defined here once.
 */
export const DEFAULT_CANVAS_OAUTH_SCOPES: readonly string[] = [
  "url:GET|/api/v1/users/:user_id/profile",
  "url:GET|/api/v1/users/:id",
  "url:GET|/api/v1/courses",
  "url:GET|/api/v1/courses/:id",
  "url:GET|/api/v1/courses/:course_id/enrollments",
  "url:GET|/api/v1/courses/:course_id/folders/:id",
  "url:GET|/api/v1/folders/:id",
  "url:GET|/api/v1/folders/:id/folders",
  "url:GET|/api/v1/folders/:id/files",
  "url:GET|/api/v1/files/:id",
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
