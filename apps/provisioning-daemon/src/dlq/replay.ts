import {
  DLQ_PARK_REASONS,
  type DlqEntry,
  describeError,
  type Grant,
} from "@sjtu-knowledge/provisioning-core";
import { deleteWorkspace } from "../course-management.ts";
import type { DaemonDeps } from "../deps.ts";
import { provisionGrant } from "../pipeline/provision.ts";
import {
  ADD_MEMBER_OPERATION,
  DELETE_WORKSPACE_OPERATION,
  PROVISION_OPERATIONS,
  REMOVE_MEMBER_OPERATION,
} from "../pipeline/steps.ts";
import { ensureStudentActive, removeStudent } from "../roster/sweep.ts";

export interface DlqBackoff {
  baseBackoffMs: number;
  maxRetries: number;
}

/** How long a parked entry waits before resurfacing for manual handling. */
const PARK_DURATION_MS = 365 * 24 * 60 * 60 * 1000;

/** The park marker operators grep for; a re-park must not nest it. */
const RETRY_CAP_MARKER = `${DLQ_PARK_REASONS.retryCapReached}:`;

/**
 * Raised when an entry can never succeed as recorded: an unknown operation
 * or a malformed payload. The entry is parked instead of backing off.
 */
export class UnreplayableEntryError extends Error {}

/**
 * Raised when another run already holds the entry's grant row. The entry is
 * left for the next pass without spending its retry budget.
 */
export class ClaimContendedError extends Error {}

/** Every pipeline step replays the course pipeline. */
const PROVISION_OPS: ReadonlySet<string> = new Set(PROVISION_OPERATIONS);

/**
 * Replay every due dlq entry. Provisioning step entries re-run the course
 * pipeline, membership entries are retried through the shared roster
 * helpers, and failures get exponential backoff until the retry cap.
 * Entries that can never succeed are parked with a clear marker instead.
 */
export async function runDlqReplay(deps: DaemonDeps, backoff: DlqBackoff): Promise<void> {
  const entries = await deps.dlq.claimDue(100);
  for (const entry of entries) {
    // A successful replay retires the other provisioning entries of its
    // course, including ones captured in this snapshot; never replay a
    // retired entry, or it would apply its stale payload over the completed
    // mapping.
    if ((await deps.dlq.findById(entry.id)) === null) continue;
    if (entry.retries >= backoff.maxRetries) {
      // The retry budget is spent: park instead of claiming and skipping
      // the entry on every pass, so diagnostics show a terminal state
      // rather than a due entry that is never replayed.
      await park(deps, entry, retryCapReason(entry.error));
      continue;
    }
    try {
      await replayEntry(deps, entry);
      await deps.dlq.markSucceeded(entry.id);
    } catch (error) {
      if (error instanceof UnreplayableEntryError) {
        await park(deps, entry, `${DLQ_PARK_REASONS.unreplayable}: ${error.message}`);
        continue;
      }
      if (error instanceof ClaimContendedError) {
        // The row is being processed by another run; leave the entry alone so
        // contention does not consume its retry budget and park a healthy
        // entry.
        continue;
      }
      const message = describeError(error);
      const retries = entry.retries + 1;
      const nextRetryAt = new Date(Date.now() + backoff.baseBackoffMs * 2 ** retries);
      await deps.dlq.markFailed(entry.id, message, nextRetryAt);
    }
  }
}

/** Push an entry out of the retry window for manual handling. */
async function park(deps: DaemonDeps, entry: DlqEntry, reason: string): Promise<void> {
  await deps.dlq.markParked(entry.id, reason, new Date(Date.now() + PARK_DURATION_MS));
}

/**
 * The park reason for an entry whose retry budget is spent. An entry parked
 * once and resurfacing keeps its original marker instead of nesting it.
 */
function retryCapReason(error: string | null): string {
  if (error?.startsWith(RETRY_CAP_MARKER)) return error;
  return `${RETRY_CAP_MARKER} ${error ?? "unknown error"}`;
}

async function replayEntry(deps: DaemonDeps, entry: DlqEntry): Promise<void> {
  const payload = entry.payload as
    | { courseId?: number; sisUserId?: string; email?: string }
    | undefined;
  const courseId = payload?.courseId ?? entry.courseId;
  if (entry.operation === ADD_MEMBER_OPERATION) {
    const { sisUserId, email } = payload ?? {};
    if (courseId === undefined || sisUserId === undefined) {
      throw new UnreplayableEntryError(
        `${ADD_MEMBER_OPERATION} entry is missing course id or sis user id`,
      );
    }
    await ensureStudentActive(deps, await requireGrant(deps, courseId), sisUserId, email ?? null);
    return;
  }
  if (entry.operation === REMOVE_MEMBER_OPERATION) {
    const { sisUserId } = payload ?? {};
    if (courseId === undefined || sisUserId === undefined) {
      throw new UnreplayableEntryError(
        `${REMOVE_MEMBER_OPERATION} entry is missing course id or sis user id`,
      );
    }
    await removeStudent(deps, await requireGrant(deps, courseId), sisUserId);
    return;
  }
  if (entry.operation === DELETE_WORKSPACE_OPERATION) {
    if (courseId === undefined) {
      throw new UnreplayableEntryError(`${DELETE_WORKSPACE_OPERATION} entry is missing course id`);
    }
    const grant = await requireGrant(deps, courseId);
    if (grant.status === "archived" || grant.status === "purged") return;
    if (grant.status !== "deleting" && grant.status !== "delete_error") {
      throw new UnreplayableEntryError(`course ${courseId} is not pending deletion`);
    }
    await deleteWorkspace(deps, grant);
    return;
  }
  if (PROVISION_OPS.has(entry.operation)) {
    if (courseId === undefined) {
      throw new UnreplayableEntryError(`entry ${entry.operation} is missing course id`);
    }
    // Re-claim the grant row (FOR UPDATE SKIP LOCKED in Postgres) so a
    // concurrent watch or replay does not claim the same course twice at
    // the same time. The claim is released only when this entry acquired
    // it, so a row another run holds is never released from under it. The
    // start time bounds the success-time retirement to entries older than
    // this replay.
    const runStartedAt = new Date();
    const grant = await deps.grants.claimById(courseId);
    if (grant === null) {
      // claimById cannot tell a missing row from one another run holds. A
      // missing row never appears on its own, so it must back off toward the
      // retry cap and park; only a held row is contention and is skipped.
      const latest = await deps.grants.getByCourseId(courseId);
      if (latest === null) throw new Error(`no grant for course ${courseId}`);
      throw new ClaimContendedError(`grant for course ${courseId} is claimed by another run`);
    }
    try {
      if (grant.status === "archived" || grant.status === "purged") {
        // The course is gone; the failed provisioning is moot.
        return;
      }
      if (grant.status === "reauthorize") {
        // Replay once the teacher re-authorizes and the course is pending again.
        throw new Error(`course ${courseId} is reauthorized, provisioning deferred`);
      }
      await provisionGrant(deps, grant, runStartedAt);
    } finally {
      await deps.grants.releaseClaim(courseId);
    }
    return;
  }
  throw new UnreplayableEntryError(`no handler for operation ${entry.operation}`);
}

async function requireGrant(deps: DaemonDeps, courseId: number): Promise<Grant> {
  const grant = await deps.grants.getByCourseId(courseId);
  if (grant === null) throw new Error(`no grant for course ${courseId}`);
  return grant;
}
