import { CanvasApiError } from "@sjtu-knowledge/provisioning-core";

export { CanvasApiError };

/** True when a Canvas error is an authentication failure (401). */
export function isUnauthorized(error: unknown): error is CanvasApiError {
  return error instanceof CanvasApiError && error.status === 401;
}

/** True when a Canvas error is a permission or scope failure (403). */
export function isForbidden(error: unknown): error is CanvasApiError {
  return error instanceof CanvasApiError && error.status === 403;
}

/** Canvas course workflow states; a published, usable course is "available". */
export type CanvasCourseWorkflowState = "unpublished" | "available" | "completed" | "deleted";

export interface CanvasCourse {
  id: number;
  workflowState: CanvasCourseWorkflowState;
  /**
   * Opaque LTI context id (HMAC of the numeric course id), present when the
   * request carries include[]=lti_context_id and Canvas exposes the value.
   */
  ltiContextId?: string;
  /**
   * Canvas SIS course id (`sis_source_id`). A base course attribute, so no
   * include is needed; absent when the caller cannot read SIS data.
   */
  sisCourseId?: string;
}

export interface CanvasEnrollment {
  email?: string;
  sisUserId?: string;
  /** Canvas enrollment type; absent when the endpoint does not return it. */
  type?: string;
}

/** One page of an enrollments listing; nextPage is an opaque continuation token. */
export interface CanvasEnrollmentPage {
  items: CanvasEnrollment[];
  nextPage: string | null;
}

/**
 * Cap on the pages of one enrollment listing walk, so a broken pagination
 * Link header cannot loop forever.
 */
export const MAX_ENROLLMENT_PAGES = 50;

/**
 * Walk every page of an enrollment listing and return the concatenated
 * items. The callback receives the continuation token of the page to fetch,
 * starting with null for the first page.
 */
export async function collectEnrollmentPages(
  fetchPage: (page: string | null) => Promise<CanvasEnrollmentPage>,
): Promise<CanvasEnrollment[]> {
  const items: CanvasEnrollment[] = [];
  let page: string | null = null;
  for (let pages = 0; ; pages += 1) {
    if (pages >= MAX_ENROLLMENT_PAGES) {
      throw new Error(`enrollment pagination exceeded ${MAX_ENROLLMENT_PAGES} pages`);
    }
    const result = await fetchPage(page);
    items.push(...result.items);
    page = result.nextPage;
    if (page === null) break;
  }
  return items;
}

export interface CanvasRefreshResult {
  accessToken: string;
  /** Confidential clients do not rotate the refresh token and omit it. */
  refreshToken?: string;
}

/**
 * Read-side Canvas client driven by teacher OAuth tokens. Each read carries
 * the caller's access token explicitly, so concurrent ticks for different
 * teachers never share mutable auth state. The implementation requests email
 * and sis user ids via includes, pages enrollments with a fixed page size,
 * and refreshes tokens through the OAuth token endpoint.
 */
export interface CanvasClient {
  /** Throws CanvasApiError with status 404 when the course does not exist. */
  getCourse(courseId: number, accessToken: string): Promise<CanvasCourse>;
  /** Teachers of the course, one entry per TeacherEnrollment. */
  listTeachers(courseId: number, accessToken: string): Promise<CanvasEnrollment[]>;
  /** Enrollments for one course, starting at page null. */
  listEnrollments(
    courseId: number,
    page: string | null,
    accessToken: string,
  ): Promise<CanvasEnrollmentPage>;
  refreshToken(refreshToken: string): Promise<CanvasRefreshResult>;
  /**
   * Swap an OAuth authorization code for a token pair at the token
   * endpoint. Unlike the refresh grant, the code exchange always carries a
   * refresh token.
   */
  exchangeCode(code: string, redirectUri: string): Promise<CanvasRefreshResult>;
}
