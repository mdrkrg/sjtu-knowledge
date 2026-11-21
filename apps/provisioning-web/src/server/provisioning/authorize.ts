import type {
  AppliedLocalTransition,
  GrantStatus,
  LocalTransitionPlan,
  LocalTransitionRequest,
} from "@sjtu-knowledge/provisioning-core";

/**
 * How the portal names the re-authorization transition it just applied. The
 * plan comes from the applied outcome (core decides via `nextGrantState`), so
 * a new grant status cannot silently lose its audit action.
 */
const REAUTHORIZATION_AUDIT: Record<
  Exclude<LocalTransitionPlan["kind"], "noop" | "defer">,
  string
> = {
  rebuild: "course.provisioning.reprovision",
  requeue: "course.provisioning.requeue",
  restore: "course.provisioning.restore",
};

/**
 * How the portal records a confirmation that could apply nothing because a
 * deletion is still rolling forward. This stage queues no intent, so the
 * event exists to make the non-event visible: the teacher has to re-authorize
 * once the grant lands `purged`.
 */
const REAUTHORIZATION_DEFERRED = "course.provisioning.reauthorization_deferred";

/** What the confirmation did with the confirmations it was given. */
export interface AuthorizeCoursesResult {
  /** True when at least one course could not be applied because a deletion is
   * still running. The consent and the credential are committed regardless. */
  deferred: boolean;
}

export interface SelectedCanvasCourse {
  id: number;
  name: string;
  code: string;
  termId: string | null;
  termName: string | null;
  /** Canvas SIS course id; null when Canvas hides SIS data or none is set. */
  sisCourseId: string | null;
}

export interface CanvasCredential {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
}

export interface ExistingGrant {
  courseId: number;
  activeSyncTeacherEmail: string;
  status: GrantStatus;
}

export interface AuthorizationPortalIdentity {
  sessionId: string;
  canvasUserId: string;
  email: string;
}

export interface AuthorizationStore {
  transact(work: () => Promise<void>): Promise<void>;
  getGrantForUpdate(courseId: number): Promise<ExistingGrant | null>;
  saveToken(email: string, credential: CanvasCredential): Promise<void>;
  insertGrant(grant: {
    courseId: number;
    activeSyncTeacherEmail: string;
    activeSyncTeacherSisUserId: string | null;
    status: "pending";
    termId: string | null;
    courseName: string;
    courseCode: string;
    termName: string | null;
    sisCourseId: string | null;
  }): Promise<void>;
  addCourseTeacher(teacher: {
    courseId: number;
    teacherEmail: string;
    status: "pending";
    authorizedAt: Date;
    revokedAt: null;
  }): Promise<void>;
  /**
   * Apply one local transition (rebuild / requeue / restore / no-op) for a
   * re-authenticating teacher. The decision and the field surgery live in
   * core; the portal only names the command. Returns the applied plan, or
   * null when the grant row changed underneath the request.
   */
  applyLocalTransition(
    courseId: number,
    input: LocalTransitionRequest,
  ): Promise<AppliedLocalTransition | null>;
  /** Record a portal audit event for an authorization-side state change. */
  appendAudit(input: {
    actor: { canvasUserId: string; email: string };
    action: string;
    courseId: number;
    metadata: Record<string, unknown>;
  }): Promise<void>;
  saveConsent(consent: {
    teacherEmail: string;
    courseId: number;
    authorizedAt: Date;
    confirmedAt: Date;
  }): Promise<void>;
  completeAuthorizationSession(
    transactionId: string,
    identity: AuthorizationPortalIdentity,
  ): Promise<boolean>;
}

export interface AuthorizeCoursesInput {
  teacherEmail: string;
  teacherSisUserId: string | null;
  credential: CanvasCredential | null;
  courses: SelectedCanvasCourse[];
  authorizedAt: Date;
  authorizationTransactionId?: string | null;
  portalIdentity?: AuthorizationPortalIdentity;
}

export async function authorizeCourses(
  store: AuthorizationStore,
  input: AuthorizeCoursesInput,
): Promise<AuthorizeCoursesResult> {
  const email = input.teacherEmail.trim().toLowerCase();
  let deferred = false;
  await store.transact(async () => {
    // Lock the grant rows in a deterministic order. Concurrent authorizations
    // that overlap on courses would otherwise acquire the same row locks in
    // opposite orders and deadlock (Postgres aborts one side).
    const courses = [...input.courses].sort((left, right) => left.id - right.id);
    const grants: (ExistingGrant | null)[] = [];
    for (const course of courses) {
      grants.push(await store.getGrantForUpdate(course.id));
    }
    if (input.credential) await store.saveToken(email, input.credential);
    for (const [index, grant] of grants.entries()) {
      const course = courses[index];
      if (!course) continue;
      if (!grant) {
        await store.insertGrant({
          courseId: course.id,
          activeSyncTeacherEmail: email,
          activeSyncTeacherSisUserId: input.teacherSisUserId,
          status: "pending",
          termId: course.termId,
          termName: course.termName,
          courseName: course.name,
          courseCode: course.code,
          sisCourseId: course.sisCourseId,
        });
        await store.addCourseTeacher({
          courseId: course.id,
          teacherEmail: email,
          status: "pending",
          authorizedAt: input.authorizedAt,
          revokedAt: null,
        });
      } else {
        // Re-opening the authorization cycle is how a teacher says "this
        // course must work again"; a row that is already live is left alone by
        // the upsert. The transition itself is a core command — the portal
        // does not write grant fields.
        await store.addCourseTeacher({
          courseId: course.id,
          teacherEmail: email,
          status: "pending",
          authorizedAt: input.authorizedAt,
          revokedAt: null,
        });
        const applied = await store.applyLocalTransition(course.id, {
          teacherEmail: email,
          teacherSisUserId: input.teacherSisUserId,
          requestedAt: input.authorizedAt,
        });
        if (applied === null) throw new Error("Course authorization changed; refresh and retry");
        if (applied.plan.kind === "defer") {
          // The deletion rolls forward and nothing was applied, so the teacher
          // has to be told; a success message here would be a lie.
          deferred = true;
          if (input.portalIdentity) {
            await store.appendAudit({
              actor: {
                canvasUserId: input.portalIdentity.canvasUserId,
                email: input.portalIdentity.email,
              },
              action: REAUTHORIZATION_DEFERRED,
              courseId: course.id,
              metadata: { previousStatus: grant.status },
            });
          }
        } else if (applied.plan.kind !== "noop" && input.portalIdentity) {
          // A no-op is a credential refresh, not a state change, so it stays
          // out of the audit history.
          await store.appendAudit({
            actor: {
              canvasUserId: input.portalIdentity.canvasUserId,
              email: input.portalIdentity.email,
            },
            action: REAUTHORIZATION_AUDIT[applied.plan.kind],
            courseId: course.id,
            metadata: { previousStatus: grant.status, plan: applied.plan.kind },
          });
        }
      }
      await store.saveConsent({
        teacherEmail: email,
        courseId: course.id,
        authorizedAt: input.authorizedAt,
        confirmedAt: new Date(),
      });
    }
    if (input.authorizationTransactionId) {
      if (!input.portalIdentity) throw new Error("Portal identity is required");
      const completed = await store.completeAuthorizationSession(
        input.authorizationTransactionId,
        input.portalIdentity,
      );
      if (completed !== true) throw new Error("Canvas authorization changed; refresh and retry");
    }
  });
  return { deferred };
}
