import type { DaemonDeps } from "../deps.ts";

/**
 * Refresh one teacher's Canvas token and push the fresh credentials to every
 * active datasource of that teacher. Returns false when no token is stored or
 * the refresh fails, leaving the caller free to reauthorize the courses.
 */
export async function refreshTeacherToken(
  deps: DaemonDeps,
  teacherEmail: string,
): Promise<boolean> {
  void deps;
  void teacherEmail;
  throw new Error("not implemented");
}
