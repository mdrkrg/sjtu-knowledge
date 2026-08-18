import type { DaemonDeps } from "../deps.ts";
import type { Grant } from "../types.ts";

/**
 * Sweep every active course: run health checks, refresh the roster, and
 * converge membership. One failing course does not stop the others.
 */
export async function runRosterSweep(deps: DaemonDeps): Promise<void> {
  void deps;
  throw new Error("not implemented");
}

/**
 * Health checks and roster convergence for one course. Reauthorizes the
 * course when the primary teacher leaves or credentials fail, archives it
 * when the course is gone or no longer active, and otherwise converges the
 * local enrollments against Canvas.
 */
export async function sweepCourse(deps: DaemonDeps, grant: Grant): Promise<void> {
  void deps;
  void grant;
  throw new Error("not implemented");
}
