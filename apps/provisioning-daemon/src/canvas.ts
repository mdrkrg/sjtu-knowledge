/** Raised for a failed Canvas API call; status carries the HTTP code. */
export class CanvasApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CanvasApiError";
    this.status = status;
  }
}

export interface CanvasCourse {
  id: number;
  workflowState: string;
}

export interface CanvasEnrollment {
  email?: string;
  sisUserId?: string;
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
  /** Throws CanvasApiError with status 404 when the course does not exist. */
  getCourse(courseId: number): Promise<CanvasCourse>;
  /** Teachers of the course, one entry per TeacherEnrollment. */
  listTeachers(courseId: number): Promise<CanvasEnrollment[]>;
  /** Enrollments for one course, starting at page null. */
  listEnrollments(courseId: number, page: string | null): Promise<CanvasEnrollmentPage>;
  refreshToken(refreshToken: string): Promise<CanvasRefreshResult>;
}
