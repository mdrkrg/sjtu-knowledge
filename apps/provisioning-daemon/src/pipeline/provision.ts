import {
  clearedSyncRequestRetry,
  describeError,
  type Grant,
} from "@sjtu-knowledge/provisioning-core";
import { WeKnoraApiError } from "@sjtu-knowledge/weknora-sdk";
import { backfillCanvasCourseRefs } from "../canvas-refs.ts";
import type { DaemonDeps } from "../deps.ts";
import { ensureTeacherMember } from "../roster/sweep.ts";
import { withTeacherTokenRetry } from "../tokens/refresh.ts";
import { courseLabels } from "./course-labels.ts";
import { PipelineStep, PROVISION_COURSE_OPERATION, PROVISION_OPERATIONS } from "./steps.ts";

/**
 * WeKnora cron schedule for a course's Canvas datasource. Every datasource
 * sharing one wall-clock trigger enqueues its sync at the same minute,
 * monopolising the shared maintenance pool for the whole drain window; a
 * stable per-course slot keeps the six-hour cadence while spreading the
 * fleet across the grid. The hour list is explicit so the schedule does not
 * depend on step-syntax parsing. WeKnora requires six fields, starting with seconds.
 */
export function syncScheduleForCourse(courseId: number): string {
  const minute = courseId % 60;
  const hourOffset = Math.floor(courseId / 60) % 6;
  const hours = [0, 6, 12, 18].map((hour) => hour + hourOffset);
  return `0 ${minute} ${hours.join(",")} * * *`;
}

/** A pipeline step failure carrying the step name and step context for the dlq. */
class ProvisionStepError extends Error {
  readonly step: string;
  readonly context: Record<string, unknown>;

  constructor(step: string, cause: unknown, context: Record<string, unknown> = {}) {
    super(describeError(cause));
    this.name = "ProvisionStepError";
    this.step = step;
    this.context = context;
  }
}

async function runStep<T>(
  stepName: string,
  fn: () => Promise<T>,
  context: Record<string, unknown> = {},
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw new ProvisionStepError(stepName, error, context);
  }
}

/**
 * Run the find step and adopt its exact match; otherwise run the
 * create step. Find and create failures keep their own step names in the
 * dlq, so replay converges both the same way.
 */
async function findOrCreate<T>(
  findStep: string,
  find: () => Promise<T | null>,
  createStep: string,
  create: () => Promise<T>,
): Promise<{ value: T; adopted: boolean }> {
  const found = await runStep(findStep, find);
  if (found !== null) return { value: found, adopted: true };
  try {
    return { value: await create(), adopted: false };
  } catch (error) {
    // Another writer may have created this key after our lookup. Adopt only
    // a confirmed match; an unrelated conflict must retain the create step.
    if (error instanceof WeKnoraApiError && error.status === 409) {
      const winner = await runStep(findStep, find);
      if (winner !== null) return { value: winner, adopted: true };
    }
    throw new ProvisionStepError(createStep, error);
  }
}

/**
 * Consume every pending grant and run the provisioning pipeline for it.
 * A failing course is recorded as error and enqueued to the dlq while the
 * remaining courses keep processing.
 */
export async function runProvisionPending(deps: DaemonDeps): Promise<void> {
  // The run start bounds the success-time retirement: entries written after
  // it may carry a newer failure signal and must survive the batch.
  const runStartedAt = new Date();
  const grants = await deps.grants.claimPending(100);
  const unprocessed = new Set(grants.map((grant) => grant.courseId));
  let recordingError: unknown;
  try {
    for (const grant of grants) {
      try {
        await provisionGrant(deps, grant, runStartedAt);
      } catch (error) {
        try {
          await recordProvisionFailure(deps, grant, error);
        } catch (recordError) {
          // A broken failure-recording write must not skip the rest of the
          // batch; surface it once the batch has run.
          recordingError ??= recordError;
        }
      } finally {
        // The claim marks work in flight; releasing it lets a later run (a
        // re-authorized grant or a dlq replay) claim the same row again.
        unprocessed.delete(grant.courseId);
        await deps.grants.releaseClaim(grant.courseId);
      }
    }
  } finally {
    // Defensive: only claims this batch still holds need releasing. A claim
    // released after its course finished may already belong to another run;
    // releasing it again would steal that run's in-flight marker.
    for (const courseId of unprocessed) {
      await deps.grants.releaseClaim(courseId);
    }
  }
  if (recordingError !== undefined) throw recordingError;
}

/** Record a failed provisioning as an error grant plus a replayable dlq entry. */
async function recordProvisionFailure(
  deps: DaemonDeps,
  grant: Grant,
  error: unknown,
): Promise<void> {
  const message = describeError(error);
  const operation = error instanceof ProvisionStepError ? error.step : PROVISION_COURSE_OPERATION;
  const latest = (await deps.grants.getByCourseId(grant.courseId)) ?? grant;
  await deps.grants.update({
    ...latest,
    status: "error",
    lastSyncError: message,
    updatedAt: new Date(),
  });
  await deps.dlq.enqueue({
    courseId: grant.courseId,
    operation,
    payload: {
      courseId: grant.courseId,
      ...(error instanceof ProvisionStepError ? error.context : {}),
    },
    error: message,
  });
}

/**
 * Provision one course. Steps are idempotent: resources already mapped on
 * the grant are reused, and mappings are persisted as soon as each step
 * succeeds so a retry resumes from the first incomplete step.
 *
 * `runStartedAt` is when the work that led here began; it bounds the
 * success-time retirement of this course's older provisioning entries.
 */
export async function provisionGrant(
  deps: DaemonDeps,
  grant: Grant,
  runStartedAt: Date,
): Promise<void> {
  let current = grant;
  if ((!grant.tenantId && grant.kbId) || (!grant.kbId && grant.dsId)) {
    throw new Error("Cannot reuse a mapped child without its parent mapping");
  }
  const labels = courseLabels(current);
  const externalId = `canvas:${current.courseId}`;
  const kbExternalId = `${externalId}:kb`;
  const dsExternalId = `${externalId}:ds`;

  let tenantId = current.tenantId;
  if (tenantId === null) {
    const { value: tenant } = await findOrCreate(
      PipelineStep.findTenant,
      () => deps.weknora.findTenantByExternalId(externalId),
      PipelineStep.createTenant,
      () =>
        deps.weknora.createTenant({
          externalId,
          name: labels.tenantName,
          description: labels.description,
        }),
    );
    tenantId = tenant.id;
    current = { ...current, tenantId, updatedAt: new Date() };
    await runStep(PipelineStep.persistTenant, () => deps.grants.update(current));
  }

  const pendingTeachers = await runStep(PipelineStep.loadPendingTeachers, () =>
    deps.courseTeachers.listPendingByCourse(current.courseId),
  );
  for (const teacher of pendingTeachers) {
    // Provisioning runs without a Canvas token: teacher WeKnora accounts are
    // keyed by the teacher's sis id, which the Portal captured at consent
    // time for the authorising teacher. Any other pending row (or a missing
    // sis id) stays pending and converges at the first authenticated sweep.
    if (teacher.teacherEmail !== current.activeSyncTeacherEmail) continue;
    const teacherSisUserId = current.activeSyncTeacherSisUserId;
    if (teacherSisUserId === null) continue;
    await runStep(
      PipelineStep.addTeacherMember,
      () => ensureTeacherMember(deps, tenantId, teacherSisUserId),
      { teacherEmail: teacher.teacherEmail },
    );
    await runStep(
      PipelineStep.markTeacherActive,
      () => deps.courseTeachers.updateStatus(current.courseId, teacher.teacherEmail, "active"),
      { teacherEmail: teacher.teacherEmail },
    );
  }

  let kbId = current.kbId;
  if (kbId === null) {
    const { value: kb } = await findOrCreate(
      PipelineStep.findKnowledgeBase,
      () => deps.weknora.findKnowledgeBaseByExternalId(tenantId, kbExternalId),
      PipelineStep.createKnowledgeBase,
      () =>
        deps.weknora.createKnowledgeBase(tenantId, {
          externalId: kbExternalId,
          name: labels.knowledgeBaseName,
          description: labels.description,
        }),
    );
    kbId = kb.id;
    current = { ...current, kbId, updatedAt: new Date() };
    await runStep(PipelineStep.persistKnowledgeBase, () => deps.grants.update(current));
  }

  let adoptedDataSource = false;
  let dsId = current.dsId;
  if (dsId === null) {
    const { value: ds, adopted } = await findOrCreate(
      PipelineStep.findDataSource,
      () => deps.weknora.findDataSourceByExternalId(tenantId, kbId, dsExternalId),
      PipelineStep.createDataSource,
      () =>
        deps.weknora.createDataSource(tenantId, {
          type: "canvas",
          name: `course-${current.courseId}`,
          externalId: dsExternalId,
          knowledgeBaseId: kbId,
          resourceIds: [`course:${current.courseId}`],
          syncSchedule: syncScheduleForCourse(current.courseId),
          syncMode: "incremental",
          syncDeletions: true,
        }),
    );
    adoptedDataSource = adopted;
    dsId = ds.id;
    current = { ...current, dsId, updatedAt: new Date() };
    await runStep(PipelineStep.persistDataSource, () => deps.grants.update(current));
  }

  const token = await runStep(PipelineStep.loadToken, async () => {
    const stored = await deps.tokens.get(current.activeSyncTeacherEmail);
    if (stored === null) {
      throw new Error(`no token stored for ${current.activeSyncTeacherEmail}`);
    }
    return stored;
  });

  await runStep(PipelineStep.backfillLtiContextId, async () => {
    const outcome = await withTeacherTokenRetry(
      deps,
      current.activeSyncTeacherEmail,
      (accessToken) => deps.canvas.getCourse(current.courseId, accessToken),
    );
    if (outcome.kind === "unavailable") {
      throw new Error(`canvas token unavailable: ${outcome.reason}`);
    }
    current = await backfillCanvasCourseRefs(deps.grants, current, outcome.value);
  });

  // WeKnora syncs files with the plaintext tokens; the vault envelopes are
  // decrypted only in memory for this call. Re-read after the backfill so a
  // token refreshed on a 401 is the one pushed.
  await runStep(PipelineStep.putCredentials, async () => {
    const latest = (await deps.tokens.get(current.activeSyncTeacherEmail)) ?? token;
    const credentials = {
      access_token: await deps.vault.decrypt(latest.encryptedAccessToken),
      refresh_token: await deps.vault.decrypt(latest.encryptedRefreshToken),
    };
    await deps.weknora.putCredentials(tenantId, dsId, credentials);
  });

  // A datasource mapped before this run, or one adopted by external ID, must be
  // resumed; only a freshly created one is already active.
  const hadDataSource = grant.dsId !== null || adoptedDataSource;

  // A paused course keeps its datasource paused: record the pending sync
  // demand instead of resuming or triggering it, so resume projects it.
  const syncPaused = current.syncPausedAt !== null;
  if (hadDataSource && !syncPaused) {
    await runStep(PipelineStep.resumeDatasource, () =>
      deps.weknora.resumeDataSource(tenantId, dsId),
    );
  }

  if (syncPaused) {
    if (current.syncRequestedAt === null) {
      current = {
        ...current,
        syncRequestedAt: new Date(),
        ...clearedSyncRequestRetry(),
      };
    }
  } else {
    await runStep(PipelineStep.triggerSync, () => deps.weknora.triggerSync(tenantId, dsId));
  }

  current = { ...current, status: "active", lastSyncError: null, updatedAt: new Date() };
  await runStep(PipelineStep.persistActive, () => deps.grants.update(current));

  // Provisioning succeeded, so any earlier provisioning entry for this course
  // is superseded; retire it instead of letting it replay the pipeline again
  // in parallel with the completed course. Entries written after this run
  // started are newer than the success and kept.
  try {
    await deps.dlq.deleteByCourse(current.courseId, PROVISION_OPERATIONS, runStartedAt);
  } catch {
    // Best-effort cleanup: a stale entry only costs one extra idempotent
    // replay, so a cleanup failure must not fail a completed provisioning.
  }
}
