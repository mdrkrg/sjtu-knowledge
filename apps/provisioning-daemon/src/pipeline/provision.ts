import type { DaemonDeps } from "../deps.ts";
import type { Grant } from "../types.ts";

/**
 * Consume every pending grant and run the provisioning pipeline for it.
 * A failing course is recorded as error and enqueued to the dlq while the
 * remaining courses keep processing.
 */
export async function runProvisionPending(deps: DaemonDeps): Promise<void> {
  void deps;
  throw new Error("not implemented");
}

/**
 * Provision one course. Steps are idempotent: resources already mapped on
 * the grant are reused, and mappings are persisted as soon as each step
 * succeeds so a retry resumes from the first incomplete step.
 */
export async function provisionGrant(deps: DaemonDeps, grant: Grant): Promise<void> {
  void deps;
  void grant;
  throw new Error("not implemented");
}
