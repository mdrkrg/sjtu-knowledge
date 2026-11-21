import { exchangeCanvasCode, refreshCanvasToken } from "@sjtu-knowledge/provisioning-core";
import {
  CanvasApiError,
  type CanvasClient,
  type CanvasCourse,
  type CanvasEnrollment,
  type CanvasEnrollmentPage,
  type CanvasRefreshResult,
  collectEnrollmentPages,
} from "../canvas.ts";

const API_PREFIX = "/api/v1";
const PAGE_SIZE = 100;
/** Abort any Canvas request that stays open longer than this. */
const REQUEST_TIMEOUT_MS = 30_000;

interface CanvasEnrollmentRecord {
  type?: string;
  user?: { email?: string; sis_user_id?: string | null };
}

/** Parse the `Link: <url>; rel="next"` pagination header into the next URL. */
function nextPageFrom(linkHeader: string | null): string | null {
  if (linkHeader === null) return null;
  for (const part of linkHeader.split(",")) {
    const [rawUrl, ...rest] = part.split(";").map((chunk) => chunk.trim());
    if (rawUrl?.startsWith("<") && rest.some((chunk) => chunk === 'rel="next"')) {
      return rawUrl.slice(1, -1);
    }
  }
  return null;
}

function toEnrollment(record: CanvasEnrollmentRecord): CanvasEnrollment {
  const enrollment: CanvasEnrollment = {};
  // The email include lands on the nested user object, not the record.
  if (record.type !== undefined) enrollment.type = record.type;
  if (record.user?.email !== undefined) enrollment.email = record.user.email;
  // Canvas returns the key with null for a user without a SIS pseudonym when
  // the caller may read SIS data; a null (or empty) id must read as missing,
  // or a synthetic "null@users.lti.invalid" account is provisioned.
  const sisUserId = record.user?.sis_user_id;
  if (typeof sisUserId === "string" && sisUserId !== "") enrollment.sisUserId = sisUserId;
  return enrollment;
}

/**
 * Fetch-based read-side Canvas client. Reads carry the caller's Bearer token
 * per call, so the client holds no mutable auth state. Enrollments are
 * requested with email includes and per_page=100, and paged through the Link
 * header.
 */
export class HttpCanvasClient implements CanvasClient {
  private readonly baseUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly requestTimeoutMs: number;

  constructor(
    baseUrl: string,
    clientId: string,
    clientSecret: string,
    requestTimeoutMs = REQUEST_TIMEOUT_MS,
  ) {
    this.baseUrl = baseUrl;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.requestTimeoutMs = requestTimeoutMs;
  }

  private async send(
    pathOrUrl: string | URL,
    accessToken: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const response = await fetch(new URL(pathOrUrl, this.baseUrl), {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(this.requestTimeoutMs),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) {
      const body = await response.text();
      throw new CanvasApiError(
        body.length > 0 ? body.slice(0, 300) : `canvas api error ${response.status}`,
        response.status,
      );
    }
    return response;
  }

  async getCourse(courseId: number, accessToken: string): Promise<CanvasCourse> {
    const url = new URL(`${API_PREFIX}/courses/${courseId}`, this.baseUrl);
    url.searchParams.append("include[]", "term");
    url.searchParams.append("include[]", "lti_context_id");
    const response = await this.send(url, accessToken);
    const course = (await response.json()) as {
      id: number;
      workflow_state: string;
      lti_context_id?: string;
      sis_course_id?: string | null;
    };
    return {
      id: course.id,
      workflowState: course.workflow_state as CanvasCourse["workflowState"],
      ...(course.lti_context_id != null ? { ltiContextId: course.lti_context_id } : {}),
      ...(typeof course.sis_course_id === "string" && course.sis_course_id.trim() !== ""
        ? { sisCourseId: course.sis_course_id.trim() }
        : {}),
    };
  }

  /**
   * Every teacher enrollment of a course. Canvas paginates this list (10 per
   * page by default), so reading a single page silently drops teachers on
   * courses with more than one page -- the primary-teacher health check then
   * reads a present teacher as absent, and the convergence pass never
   * provisions the ones it never saw.
   */
  async listTeachers(courseId: number, accessToken: string): Promise<CanvasEnrollment[]> {
    return collectEnrollmentPages((page) =>
      this.enrollmentPage(courseId, page, accessToken, "TeacherEnrollment"),
    );
  }

  async listEnrollments(
    courseId: number,
    page: string | null,
    accessToken: string,
  ): Promise<CanvasEnrollmentPage> {
    return this.enrollmentPage(courseId, page, accessToken);
  }

  private async enrollmentPage(
    courseId: number,
    page: string | null,
    accessToken: string,
    type?: string,
  ): Promise<CanvasEnrollmentPage> {
    // The opaque next-page token is an absolute Canvas URL.
    const url = page === null ? this.enrollmentUrl(courseId, type) : new URL(page);
    const response = await this.send(url, accessToken);
    const records = (await response.json()) as CanvasEnrollmentRecord[];
    return {
      items: records.map(toEnrollment),
      nextPage: nextPageFrom(response.headers.get("link")),
    };
  }

  private enrollmentUrl(courseId: number, type?: string): URL {
    const url = new URL(`${API_PREFIX}/courses/${courseId}/enrollments`, this.baseUrl);
    if (type !== undefined) url.searchParams.append("type[]", type);
    url.searchParams.append("per_page", String(PAGE_SIZE));
    url.searchParams.append("include[]", "email");
    url.searchParams.append("include[]", "sis_user_id");
    return url;
  }

  async refreshToken(refreshToken: string): Promise<CanvasRefreshResult> {
    const token = await refreshCanvasToken({
      baseUrl: this.baseUrl,
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      refreshToken,
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    return {
      accessToken: token.accessToken,
      ...(token.refreshToken !== undefined ? { refreshToken: token.refreshToken } : {}),
    };
  }

  async exchangeCode(code: string, redirectUri: string): Promise<CanvasRefreshResult> {
    const token = await exchangeCanvasCode({
      baseUrl: this.baseUrl,
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      code,
      redirectUri,
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    return {
      accessToken: token.accessToken,
      ...(token.refreshToken !== undefined ? { refreshToken: token.refreshToken } : {}),
    };
  }
}
