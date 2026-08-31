/** Raised for a failed Canvas API call; status carries the HTTP code. */
export class CanvasApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CanvasApiError";
    this.status = status;
  }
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

export interface CanvasRefreshResult {
  accessToken: string;
  /** Confidential clients do not rotate the refresh token and omit it. */
  refreshToken?: string;
}

/**
 * Read-side Canvas client driven by teacher OAuth tokens. The implementation
 * requests email and sis user ids via includes, pages enrollments with the
 * default page size, and refreshes tokens through the OAuth token endpoint.
 */
export interface CanvasClient {
  /**
   * Swap the access token used for subsequent calls. Called by the token
   * refresh flow so the retried request already carries the fresh token.
   */
  setAccessToken(accessToken: string): void;
  /** Throws CanvasApiError with status 404 when the course does not exist. */
  getCourse(courseId: number): Promise<CanvasCourse>;
  /** Teachers of the course, one entry per TeacherEnrollment. */
  listTeachers(courseId: number): Promise<CanvasEnrollment[]>;
  /** Enrollments for one course, starting at page null. */
  listEnrollments(courseId: number, page: string | null): Promise<CanvasEnrollmentPage>;
  refreshToken(refreshToken: string): Promise<CanvasRefreshResult>;
  /**
   * Swap an OAuth authorization code for a token pair at the token
   * endpoint. Unlike the refresh grant, the code exchange always carries a
   * refresh token.
   */
  exchangeCode(code: string, redirectUri: string): Promise<CanvasRefreshResult>;
}
