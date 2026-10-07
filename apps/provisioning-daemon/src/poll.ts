import { type ManagementRetryPolicy, runCourseManagement } from "./course-management.ts";
import type { DaemonDeps } from "./deps.ts";
import { runProvisionPending } from "./pipeline/provision.ts";

/** One watch poll round: converge management requests, then provision pending grants. */
export async function runPollOnce(
  deps: DaemonDeps,
  managementRetry: ManagementRetryPolicy,
): Promise<void> {
  await runCourseManagement(deps, managementRetry);
  await runProvisionPending(deps);
}
