import type { DlqEntry, Grant } from "@sjtu-knowledge/provisioning-core";
import type { DaemonDeps } from "../deps.ts";
import { provisionGrant } from "../pipeline/provision.ts";
import { ensureStudentActive, removeStudent } from "../roster/sweep.ts";

export interface DlqBackoff {
  baseBackoffMs: number;
  maxRetries: number;
}

const PROVISION_OPS = new Set([
  "create_tenant",
  "add_teacher_member",
  "create_knowledge_base",
  "create_datasource",
  "load_token",
  "put_credentials",
  "resume_datasource",
  "trigger_sync",
]);

/**
 * Replay every due dlq entry. Provisioning step entries re-run the course
 * pipeline, membership entries are retried through the shared roster
 * helpers, and failures get exponential backoff until the retry cap.
 */
export async function runDlqReplay(deps: DaemonDeps, backoff: DlqBackoff): Promise<void> {
  const entries = await deps.dlq.claimDue(100);
  for (const entry of entries) {
    if (entry.retries >= backoff.maxRetries) continue;
    try {
      await replayEntry(deps, entry);
      await deps.dlq.markSucceeded(entry.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const retries = entry.retries + 1;
      const nextRetryAt = new Date(Date.now() + backoff.baseBackoffMs * 2 ** retries);
      await deps.dlq.markFailed(entry.id, message, nextRetryAt);
    }
  }
}

async function replayEntry(deps: DaemonDeps, entry: DlqEntry): Promise<void> {
  const payload = entry.payload as { courseId?: number; email?: string } | undefined;
  const courseId = payload?.courseId ?? entry.courseId;
  if (entry.operation === "add_member") {
    const { email } = payload ?? {};
    if (courseId === undefined || email === undefined) {
      throw new Error(`add_member entry is missing course id or email`);
    }
    await ensureStudentActive(deps, await requireGrant(deps, courseId), email);
    return;
  }
  if (entry.operation === "remove_member") {
    const { email } = payload ?? {};
    if (courseId === undefined || email === undefined) {
      throw new Error(`remove_member entry is missing course id or email`);
    }
    await removeStudent(deps, await requireGrant(deps, courseId), email);
    return;
  }
  if (PROVISION_OPS.has(entry.operation)) {
    if (courseId === undefined) {
      throw new Error(`entry ${entry.operation} is missing course id`);
    }
    // Re-claim the grant row (FOR UPDATE SKIP LOCKED in Postgres) so a
    // concurrent watch or replay does not claim the same course twice at
    // the same time.
    const grant = await deps.grants.claimById(courseId);
    if (grant === null) {
      throw new Error(`grant for course ${courseId} is missing or claimed by another run`);
    }
    if (grant.status === "archived") {
      // The course is gone; the failed provisioning is moot.
      return;
    }
    if (grant.status === "reauthorize") {
      // Replay once the teacher re-authorizes and the course is pending again.
      throw new Error(`course ${courseId} is reauthorized, provisioning deferred`);
    }
    await provisionGrant(deps, grant);
    return;
  }
  throw new Error(`no handler for operation ${entry.operation}`);
}

async function requireGrant(deps: DaemonDeps, courseId: number): Promise<Grant> {
  const grant = await deps.grants.getByCourseId(courseId);
  if (grant === null) throw new Error(`no grant for course ${courseId}`);
  return grant;
}
