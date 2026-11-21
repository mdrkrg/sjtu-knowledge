const routePatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/api\/course-entry\/handoff$/, "/api/course-entry/handoff"],
  [/^\/api\/lti\/(launch|login|jwks)$/, "/api/lti/:action"],
  [/^\/api\/auth\/canvas\/(start|callback)$/, "/api/auth/canvas/:action"],
  [/^\/api\/auth\/logout$/, "/api/auth/logout"],
  [/^\/api\/authorize\/confirm$/, "/api/authorize/:action"],
  [/^\/api\/courses\/[^/]+\/(manage|roster)$/, "/api/courses/:courseId/:action"],
  [/^\/api\/courses$/, "/api/courses"],
  [/^\/api\/admin\/courses\/[^/]+\/roster$/, "/api/admin/courses/:courseId/roster"],
  [/^\/api\/admin\/courses\/[^/]+$/, "/api/admin/courses/:courseId"],
  [/^\/api\/admin\/courses$/, "/api/admin/courses"],
  [/^\/api\/admin\/admins$/, "/api/admin/admins"],
];

export function normalizeApiRoute(pathname: string): string {
  return routePatterns.find(([pattern]) => pattern.test(pathname))?.[1] ?? "/api/:unmatched";
}

export function requestLogLevel(status: number): "info" | "warn" | "error" {
  if (status >= 500) return "error";
  if ([403, 409, 413].includes(status)) return "warn";
  return "info";
}
