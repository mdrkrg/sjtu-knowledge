import { CanvasApiError } from "../canvas.ts";

export interface CreateUserInput {
  name: string;
  email: string;
  sisId: string;
  loginId: string;
  password?: string;
}

export interface CreateCourseInput {
  name: string;
  code: string;
  termId?: number;
}

export type EnrollmentType = "TeacherEnrollment" | "StudentEnrollment";

/**
 * Canvas fixture management driven by an admin access token: create users,
 * courses, and enrollments, keyed by SIS ids for idempotent re-runs.
 */
export class CanvasAdminClient {
  private readonly baseUrl: string;
  private readonly adminToken: string;

  constructor(baseUrl: string, adminToken: string) {
    this.baseUrl = baseUrl;
    this.adminToken = adminToken;
  }

  private async send(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(new URL(path, this.baseUrl), {
      ...init,
      headers: {
        Authorization: `Bearer ${this.adminToken}`,
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) {
      throw new CanvasApiError(`canvas admin api error ${response.status}`, response.status);
    }
    return response;
  }

  /** Look up a user by SIS id; returns null when the user does not exist. */
  async findUserBySisId(sisId: string): Promise<number | null> {
    const user = (await this.find(`/api/v1/users/sis_user_id:${encodeURIComponent(sisId)}`)) as {
      id: number;
    } | null;
    return user?.id ?? null;
  }

  /** Look up a course by its SIS code; returns null when it does not exist. */
  async findCourseBySisId(sisCode: string): Promise<number | null> {
    const course = (await this.find(
      `/api/v1/courses/sis_course_id:${encodeURIComponent(sisCode)}`,
    )) as { id: number } | null;
    return course?.id ?? null;
  }

  /** GET that resolves to null on a 404, so lookups distinguish absent rows. */
  private async find(path: string): Promise<unknown | null> {
    try {
      const response = await this.send(path);
      return await response.json();
    } catch (error) {
      if (error instanceof CanvasApiError && error.status === 404) return null;
      throw error;
    }
  }

  /** Create a user with a login pseudonym; returns the canvas user id. */
  async createUser(accountId: number, input: CreateUserInput): Promise<number> {
    const response = await this.send(`/api/v1/accounts/${accountId}/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: { name: input.name, skip_registration: true },
        // Canvas reads the SIS id only from the pseudonym; the user object
        // has no sis_user_id attribute.
        pseudonym: {
          unique_id: input.loginId,
          sis_user_id: input.sisId,
          ...(input.password !== undefined ? { password: input.password } : {}),
        },
        // Without an email channel, enrollment email includes stay empty.
        communication_channel: {
          type: "email",
          address: input.email,
          skip_confirmation: true,
        },
      }),
    });
    const user = (await response.json()) as { id: number };
    return user.id;
  }

  /** Create a course under the account; returns the canvas course id. */
  async createCourse(accountId: number, input: CreateCourseInput): Promise<number> {
    const response = await this.send(`/api/v1/accounts/${accountId}/courses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        course: {
          name: input.name,
          course_code: input.code,
          sis_course_id: input.code,
          ...(input.termId !== undefined ? { enrollment_term_id: input.termId } : {}),
        },
      }),
    });
    const course = (await response.json()) as { id: number };
    return course.id;
  }

  /** Enroll an existing user in a course as teacher or student, active. */
  async enroll(courseId: number, input: { userId: number; type: EnrollmentType }): Promise<void> {
    await this.send(`/api/v1/courses/${courseId}/enrollments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enrollment: { user_id: input.userId, type: input.type, enrollment_state: "active" },
      }),
    });
  }
}
