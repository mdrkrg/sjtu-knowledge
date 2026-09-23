export interface SelectedCanvasCourse {
  id: number;
  name: string;
  code: string;
  termId: string | null;
  termName: string | null;
}

export interface CanvasCredential {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
}

export interface ExistingGrant {
  courseId: number;
  activeSyncTeacherEmail: string;
  status: string;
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
  }): Promise<void>;
  addCourseTeacher(teacher: {
    courseId: number;
    teacherEmail: string;
    status: "pending";
    authorizedAt: Date;
    revokedAt: null;
  }): Promise<void>;
  restorePrimary(courseId: number, teacherEmail: string): Promise<boolean>;
  /** Null-only sis backfill for the primary teacher; see `GrantsRepository`. */
  setActiveSyncTeacherSisUserId(
    courseId: number,
    teacherEmail: string,
    sisUserId: string,
  ): Promise<boolean>;
  /**
   * Return a failed provisioning to the daemon's pending queue. The pipeline
   * reuses the mappings persisted by the earlier attempt, so the rerun resumes
   * at the first incomplete step instead of recreating a live workspace.
   */
  resetFailedProvisioning(courseId: number, teacherEmail: string): Promise<void>;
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
    policyVersion: string;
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
  policyVersion: string;
  authorizedAt: Date;
  authorizationTransactionId?: string | null;
  portalIdentity?: AuthorizationPortalIdentity;
}

export async function authorizeCourses(
  store: AuthorizationStore,
  input: AuthorizeCoursesInput,
): Promise<void> {
  const email = input.teacherEmail.trim().toLowerCase();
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
        });
        await store.addCourseTeacher({
          courseId: course.id,
          teacherEmail: email,
          status: "pending",
          authorizedAt: input.authorizedAt,
          revokedAt: null,
        });
      } else if (grant.activeSyncTeacherEmail !== email) {
        await store.addCourseTeacher({
          courseId: course.id,
          teacherEmail: email,
          status: "pending",
          authorizedAt: input.authorizedAt,
          revokedAt: null,
        });
      } else if (grant.status === "reauthorize") {
        const restored = await store.restorePrimary(course.id, email);
        if (!restored) throw new Error("Course authorization changed; refresh and retry");
      } else if (grant.status === "error") {
        // The dlq is the daemon's own retry, but its backoff budget is finite
        // and invisible to the teacher. Re-authorization is the teacher's
        // explicit retry, so requeue the grant instead of leaving it failed.
        await store.resetFailedProvisioning(course.id, email);
        if (input.portalIdentity) {
          await store.appendAudit({
            actor: {
              canvasUserId: input.portalIdentity.canvasUserId,
              email: input.portalIdentity.email,
            },
            action: "course.provisioning.requeue",
            courseId: course.id,
            metadata: {},
          });
        }
      }
      // The authorizing teacher is the primary on an existing grant: capture
      // an id the earlier consent missed, so the daemon can pre-create their
      // WeKnora membership without waiting for the next roster sweep. A
      // co-teacher authorization writes nothing; the grant column keys the
      // primary teacher.
      if (grant && grant.activeSyncTeacherEmail === email && input.teacherSisUserId !== null) {
        await store.setActiveSyncTeacherSisUserId(course.id, email, input.teacherSisUserId);
      }
      await store.saveConsent({
        teacherEmail: email,
        courseId: course.id,
        policyVersion: input.policyVersion,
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
}
