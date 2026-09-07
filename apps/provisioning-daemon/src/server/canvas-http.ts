import {
  CanvasApiError,
  type CanvasClient,
  type CanvasCourse,
  type CanvasEnrollment,
  type CanvasEnrollmentPage,
  type CanvasRefreshResult,
} from "../canvas.ts";

const API_PREFIX = "/api/v1";
const PAGE_SIZE = 100;
/** Abort any Canvas request that stays open longer than this. */
const REQUEST_TIMEOUT_MS = 30_000;

interface CanvasEnrollmentRecord {
  type?: string;
  user?: { email?: string; sis_user_id?: string };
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
  if (record.user?.sis_user_id !== undefined) enrollment.sisUserId = record.user.sis_user_id;
  return enrollment;
}

/**
 * Fetch-based read-side Canvas client. Reads carry the teacher's Bearer
 * token; the token can be swapped after a refresh. Enrollments are requested
 * with email includes and per_page=100, and paged through the Link header.
 */
export class HttpCanvasClient implements CanvasClient {
  private readonly baseUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly requestTimeoutMs: number;
  private accessToken: string;

  constructor(
    baseUrl: string,
    clientId: string,
    clientSecret: string,
    accessToken: string,
    requestTimeoutMs = REQUEST_TIMEOUT_MS,
  ) {
    this.baseUrl = baseUrl;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.requestTimeoutMs = requestTimeoutMs;
    this.accessToken = accessToken;
  }

  setAccessToken(accessToken: string): void {
    this.accessToken = accessToken;
  }

  private async send(pathOrUrl: string | URL, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(new URL(pathOrUrl, this.baseUrl), {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(this.requestTimeoutMs),
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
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

  async getCourse(courseId: number): Promise<CanvasCourse> {
    const url = new URL(`${API_PREFIX}/courses/${courseId}`, this.baseUrl);
    url.searchParams.append("include[]", "term");
    url.searchParams.append("include[]", "lti_context_id");
    const response = await this.send(url);
    const course = (await response.json()) as {
      id: number;
      workflow_state: string;
      lti_context_id?: string;
    };
    return {
      id: course.id,
      workflowState: course.workflow_state as CanvasCourse["workflowState"],
      ...(course.lti_context_id != null ? { ltiContextId: course.lti_context_id } : {}),
    };
  }

  async listTeachers(courseId: number): Promise<CanvasEnrollment[]> {
    const url = new URL(`${API_PREFIX}/courses/${courseId}/enrollments`, this.baseUrl);
    url.searchParams.append("type[]", "TeacherEnrollment");
    url.searchParams.append("include[]", "email");
    url.searchParams.append("include[]", "sis_user_id");
    const response = await this.send(url);
    const records = (await response.json()) as CanvasEnrollmentRecord[];
    return records.map(toEnrollment);
  }

  async listEnrollments(courseId: number, page: string | null): Promise<CanvasEnrollmentPage> {
    const url = page === null ? this.enrollmentUrl(courseId) : new URL(page); // the opaque next-page token is an absolute Canvas URL
    const response = await this.send(url);
    const records = (await response.json()) as CanvasEnrollmentRecord[];
    return {
      items: records.map(toEnrollment),
      nextPage: nextPageFrom(response.headers.get("link")),
    };
  }

  private enrollmentUrl(courseId: number): URL {
    const url = new URL(`${API_PREFIX}/courses/${courseId}/enrollments`, this.baseUrl);
    url.searchParams.append("per_page", String(PAGE_SIZE));
    url.searchParams.append("include[]", "email");
    url.searchParams.append("include[]", "sis_user_id");
    return url;
  }

  async refreshToken(refreshToken: string): Promise<CanvasRefreshResult> {
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: refreshToken,
    });
    const response = await fetch(new URL("/login/oauth2/token", this.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
      body,
    });
    if (!response.ok) {
      throw new CanvasApiError(`token refresh rejected with ${response.status}`, response.status);
    }
    const payload = (await response.json()) as { access_token: string; refresh_token?: string };
    return {
      accessToken: payload.access_token,
      ...(payload.refresh_token !== undefined ? { refreshToken: payload.refresh_token } : {}),
    };
  }

  async exchangeCode(code: string, redirectUri: string): Promise<CanvasRefreshResult> {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code,
      redirect_uri: redirectUri,
    });
    const response = await fetch(new URL("/login/oauth2/token", this.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
      body,
    });
    if (!response.ok) {
      throw new CanvasApiError(`code exchange rejected with ${response.status}`, response.status);
    }
    const payload = (await response.json()) as { access_token: string; refresh_token?: string };
    return {
      accessToken: payload.access_token,
      ...(payload.refresh_token !== undefined ? { refreshToken: payload.refresh_token } : {}),
    };
  }
}
