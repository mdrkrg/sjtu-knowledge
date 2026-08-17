import type { DaemonDeps } from "../deps.ts";
import type { Grant } from "../types.ts";

const SYNC_SCHEDULE = "0 */6 * * *";

const STEP_CREATE_TENANT = "create_tenant";
const STEP_ADD_TEACHER_MEMBER = "add_teacher_member";
const STEP_CREATE_KB = "create_knowledge_base";
const STEP_CREATE_DS = "create_datasource";
const STEP_LOAD_TOKEN = "load_token";
const STEP_PUT_CREDENTIALS = "put_credentials";
const STEP_RESUME = "resume_datasource";
const STEP_TRIGGER_SYNC = "trigger_sync";

/** A pipeline step failure carrying the step name and step context for the dlq. */
class ProvisionStepError extends Error {
  readonly step: string;
  readonly context: Record<string, unknown>;

  constructor(step: string, cause: unknown, context: Record<string, unknown> = {}) {
    super(cause instanceof Error ? cause.message : String(cause));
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

function usernameFromEmail(email: string): string {
  return email.split("@")[0];
}

/**
 * Consume every pending grant and run the provisioning pipeline for it.
 * A failing course is recorded as error and enqueued to the dlq while the
 * remaining courses keep processing.
 */
export async function runProvisionPending(deps: DaemonDeps): Promise<void> {
  const grants = await deps.grants.claimPending(100);
  for (const grant of grants) {
    try {
      await provisionGrant(deps, grant);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const operation = error instanceof ProvisionStepError ? error.step : "provision_course";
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
  }
}

/**
 * Provision one course. Steps are idempotent: resources already mapped on
 * the grant are reused, and mappings are persisted as soon as each step
 * succeeds so a retry resumes from the first incomplete step.
 */
export async function provisionGrant(deps: DaemonDeps, grant: Grant): Promise<void> {
  let current = grant;

  let tenantId = current.tenantId;
  if (tenantId === null) {
    const tenant = await runStep(STEP_CREATE_TENANT, () =>
      deps.weknora.createTenant(`course-${current.courseId}`),
    );
    tenantId = tenant.id;
    current = { ...current, tenantId: tenant.id, updatedAt: new Date() };
    await deps.grants.update(current);
  }

  const pendingTeachers = await deps.courseTeachers.listPendingByCourse(current.courseId);
  for (const teacher of pendingTeachers) {
    await runStep(
      STEP_ADD_TEACHER_MEMBER,
      async () => {
        await deps.weknora.ensureUser(
          teacher.teacherEmail,
          usernameFromEmail(teacher.teacherEmail),
        );
        await deps.weknora.addMember(tenantId, { email: teacher.teacherEmail, role: "admin" });
      },
      { teacherEmail: teacher.teacherEmail },
    );
    await deps.courseTeachers.updateStatus(current.courseId, teacher.teacherEmail, "active");
  }

  let kbId = current.kbId;
  if (kbId === null) {
    const kb = await runStep(STEP_CREATE_KB, () =>
      deps.weknora.createKnowledgeBase(`course-${current.courseId}`),
    );
    kbId = kb.id;
    current = { ...current, kbId: kb.id, updatedAt: new Date() };
    await deps.grants.update(current);
  }

  const hadDataSource = current.dsId !== null;
  let dsId = current.dsId;
  if (dsId === null) {
    const ds = await runStep(STEP_CREATE_DS, () =>
      deps.weknora.createDataSource({
        type: "canvas",
        knowledgeBaseId: kbId,
        resourceIds: [`course:${current.courseId}`],
        syncSchedule: SYNC_SCHEDULE,
        syncMode: "incremental",
        syncDeletions: true,
      }),
    );
    dsId = ds.id;
    current = { ...current, dsId: ds.id, updatedAt: new Date() };
    await deps.grants.update(current);
  }

  const token = await runStep(STEP_LOAD_TOKEN, async () => {
    const stored = await deps.tokens.get(current.primaryTeacherEmail);
    if (stored === null) {
      throw new Error(`no token stored for ${current.primaryTeacherEmail}`);
    }
    return stored;
  });

  // WeKnora syncs files with the plaintext tokens; the vault envelopes are
  // decrypted only in memory for this call.
  await runStep(STEP_PUT_CREDENTIALS, async () => {
    const credentials = {
      access_token: await deps.vault.decrypt(token.encryptedAccessToken),
      refresh_token: await deps.vault.decrypt(token.encryptedRefreshToken),
    };
    await deps.weknora.putCredentials(dsId, credentials);
  });

  if (hadDataSource) {
    await runStep(STEP_RESUME, () => deps.weknora.resumeDataSource(dsId));
  }

  await runStep(STEP_TRIGGER_SYNC, () => deps.weknora.triggerSync(dsId));

  current = { ...current, status: "active", lastSyncError: null, updatedAt: new Date() };
  await deps.grants.update(current);
}
