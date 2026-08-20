export interface SelectedCanvasCourse {
  id: number;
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
    const grants = await Promise.all(
      input.courses.map((course) => store.getGrantForUpdate(course.id)),
    );
    for (const [index, grant] of grants.entries()) {
      if (grant && grant.activeSyncTeacherEmail === email && grant.status !== "reauthorize")
        throw new Error(
          `Course ${input.courses[index]?.id ?? "unknown"} changed; refresh and retry`,
        );
    }
    if (input.credential) await store.saveToken(email, input.credential);
    for (const [index, grant] of grants.entries()) {
      const course = input.courses[index];
      if (!course) continue;
      if (!grant) {
        await store.insertGrant({
          courseId: course.id,
          activeSyncTeacherEmail: email,
          activeSyncTeacherSisUserId: input.teacherSisUserId,
          status: "pending",
          termId: course.termId,
          termName: course.termName,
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
