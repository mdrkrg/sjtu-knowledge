import { readFile } from "node:fs/promises";
import type { CanvasAdminClient, EnrollmentType } from "./canvas/admin.ts";

export interface BootstrapUserSpec {
  kind: "teacher" | "student";
  email: string;
  sisId: string;
  name: string;
  loginId: string;
  password?: string;
}

export interface BootstrapTermSpec {
  /** Stable key referenced by courses; not sent to Canvas. */
  key: string;
  name: string;
  /** SIS id used as the idempotency key; matched against existing terms. */
  sisTermId?: string;
  startAt?: string;
  endAt?: string;
}

export interface BootstrapCourseSpec {
  name: string;
  code: string;
  /** Key of a term in spec.terms; courses fall back to the default term. */
  term?: string;
  teachers: string[];
  students: string[];
}

export interface BootstrapSpec {
  accountId: number;
  terms?: BootstrapTermSpec[];
  users: BootstrapUserSpec[];
  courses: BootstrapCourseSpec[];
}

export interface BootstrapTermResult {
  key: string;
  canvasTermId: number;
  created: boolean;
}

export interface BootstrapUserResult {
  email: string;
  canvasUserId: number;
  created: boolean;
}

export interface BootstrapCourseResult {
  code: string;
  canvasCourseId: number;
  created: boolean;
  enrollments: { email: string; type: EnrollmentType }[];
}

export interface BootstrapSummary {
  terms: BootstrapTermResult[];
  users: BootstrapUserResult[];
  courses: BootstrapCourseResult[];
}

/** Load and structurally validate the bootstrap spec file. */
export async function loadBootstrapSpec(path: string): Promise<BootstrapSpec> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new Error(
      `cannot read bootstrap spec ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = JSON.parse(raw) as Partial<BootstrapSpec>;
  if (
    typeof parsed.accountId !== "number" ||
    !Array.isArray(parsed.users) ||
    !Array.isArray(parsed.courses)
  ) {
    throw new Error("bootstrap spec must contain accountId, users, and courses");
  }
  return parsed as BootstrapSpec;
}

/**
 * Create or reuse every term, user, and course, then enroll teachers and
 * students. Terms are keyed by their SIS id (or name when no SIS id is
 * given), users by their SIS ids, and courses by their SIS codes, so
 * re-runs converge instead of duplicating fixtures.
 */
export async function runBootstrap(
  client: CanvasAdminClient,
  spec: BootstrapSpec,
): Promise<BootstrapSummary> {
  const termIdByKey = new Map<string, number>();
  const terms: BootstrapTermResult[] = [];
  for (const term of spec.terms ?? []) {
    const existing = await findTermId(client, spec.accountId, term);
    const canvasTermId =
      existing ??
      (await client.createTerm(spec.accountId, {
        name: term.name,
        sisTermId: term.sisTermId,
        startAt: term.startAt,
        endAt: term.endAt,
      }));
    termIdByKey.set(term.key, canvasTermId);
    terms.push({ key: term.key, canvasTermId, created: existing === null });
  }

  const users: BootstrapUserResult[] = [];
  for (const user of spec.users) {
    const existing = await client.findUserBySisId(user.sisId);
    if (existing !== null) {
      users.push({ email: user.email, canvasUserId: existing, created: false });
      continue;
    }
    const canvasUserId = await client.createUser(spec.accountId, {
      name: user.name,
      email: user.email,
      sisId: user.sisId,
      loginId: user.loginId,
      ...(user.password !== undefined ? { password: user.password } : {}),
    });
    users.push({ email: user.email, canvasUserId, created: true });
  }

  const userIdByEmail = new Map(users.map((user) => [user.email, user.canvasUserId]));
  const courses: BootstrapCourseResult[] = [];
  for (const course of spec.courses) {
    const termId = resolveTermId(course.term, termIdByKey);
    const existing = await client.findCourseBySisId(course.code);
    const canvasCourseId =
      existing ??
      (await client.createCourse(spec.accountId, {
        name: course.name,
        code: course.code,
        termId,
      }));
    // API-created courses default to unpublished; publish so the daemon's
    // availability health check passes. Idempotent for already-published
    // courses on re-runs.
    await client.publishCourse(spec.accountId, canvasCourseId);

    const assignments: { email: string; type: EnrollmentType }[] = [
      ...course.teachers.map((email) => ({ email, type: "TeacherEnrollment" as const })),
      ...course.students.map((email) => ({ email, type: "StudentEnrollment" as const })),
    ];
    const enrollments: { email: string; type: EnrollmentType }[] = [];
    for (const assignment of assignments) {
      const userId = userIdByEmail.get(assignment.email);
      if (userId === undefined) {
        throw new Error(`course ${course.code} references unknown user ${assignment.email}`);
      }
      await client.enroll(canvasCourseId, { userId, type: assignment.type });
      enrollments.push(assignment);
    }
    courses.push({ code: course.code, canvasCourseId, created: existing === null, enrollments });
  }

  return { terms, users, courses };
}

/** Locate an existing term by SIS id, falling back to its name. */
async function findTermId(
  client: CanvasAdminClient,
  accountId: number,
  spec: BootstrapTermSpec,
): Promise<number | null> {
  const terms = await client.listTerms(accountId);
  if (spec.sisTermId !== undefined) {
    const bySis = terms.find((term) => term.sisTermId === spec.sisTermId);
    if (bySis !== undefined) return bySis.id;
  }
  return terms.find((term) => term.name === spec.name)?.id ?? null;
}

function resolveTermId(
  key: string | undefined,
  termIdByKey: Map<string, number>,
): number | undefined {
  if (key === undefined) return undefined;
  const termId = termIdByKey.get(key);
  if (termId === undefined) {
    throw new Error(`course references unknown term ${key}`);
  }
  return termId;
}
