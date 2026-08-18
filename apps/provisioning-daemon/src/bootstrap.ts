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

export interface BootstrapCourseSpec {
  name: string;
  code: string;
  teachers: string[];
  students: string[];
}

export interface BootstrapSpec {
  accountId: number;
  termId?: number;
  users: BootstrapUserSpec[];
  courses: BootstrapCourseSpec[];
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
 * Create or reuse every user and course, then enroll teachers and students.
 * Users and courses are keyed by their SIS ids so re-runs converge instead
 * of duplicating fixtures.
 */
export async function runBootstrap(
  client: CanvasAdminClient,
  spec: BootstrapSpec,
): Promise<BootstrapSummary> {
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
    const existing = await client.findCourseBySisId(course.code);
    const canvasCourseId =
      existing ??
      (await client.createCourse(spec.accountId, {
        name: course.name,
        code: course.code,
        termId: spec.termId,
      }));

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

  return { users, courses };
}
