import {
  CanvasApiError,
  exchangeCanvasCode as requestCanvasCode,
  refreshCanvasToken as requestCanvasTokenRefresh,
} from "@sjtu-knowledge/provisioning-core";
import { z } from "zod";
import { logger } from "@/server/logger";

const profileSchema = z.object({
  id: z.number(),
  primary_email: z.string().email(),
  name: z.string().min(1).optional(),
  // Present when any current/concluded teacher enrollment grants read_sis;
  // omitted when SIS data is not readable for the caller, and null for a
  // caller without a SIS pseudonym (notably account admins).
  sis_user_id: z.string().min(1).nullish(),
});
const courseSchema = z.object({
  id: z.number(),
  name: z.string(),
  course_code: z.string(),
  // Base course attribute, present only when the caller can read SIS data.
  sis_course_id: z.string().nullish(),
  workflow_state: z.string(),
  term: z.object({ id: z.union([z.string(), z.number()]), name: z.string() }).optional(),
  enrollments: z
    .array(z.object({ type: z.string(), enrollment_state: z.string().optional() }))
    .optional(),
});

export interface CanvasTokenPair {
  accessToken: string;
  refreshToken: string;
  /** Null when Canvas reports no lifetime (developer key without auto-expiry). */
  expiresAt: Date | null;
}

export interface CanvasTeacherProfile {
  id: number;
  primaryEmail: string;
  displayName: string;
  /** Canvas SIS id of the caller; null when Canvas does not supply it. */
  sisUserId: string | null;
}

export interface CanvasTeacherCourse {
  id: number;
  name: string;
  code: string;
  /** Canvas SIS course id; null when Canvas hides SIS data or none is set. */
  sisCourseId: string | null;
  workflowState: string;
  termId: string | null;
  termName: string | null;
}

/** Canvas course reads and token refresh must not hang an SSR request. */
const CANVAS_REQUEST_TIMEOUT_MS = 15_000;
const INSUFFICIENT_SCOPES = "Insufficient scopes on access token.";
const canvasErrorsSchema = z.object({ errors: z.array(z.object({ message: z.string() })) });

export function isCanvasCredentialRejected(error: unknown): boolean {
  return (
    error instanceof CanvasApiError &&
    error.oauthCode === undefined &&
    (error.status === 401 || (error.status === 403 && error.message === INSUFFICIENT_SCOPES))
  );
}

/**
 * Hard cap on course-list pages (Canvas serves 100 courses per page). The
 * list is scoped to the calling teacher, so this is a data-quality backstop,
 * not a realistic limit: truncating with a warning keeps the portal
 * responsive instead of paging forever.
 */
const MAX_COURSE_PAGES = 20;

function canvasUrl(path: string): URL {
  const base = process.env.CANVAS_BASE_URL;
  if (!base) throw new Error("CANVAS_BASE_URL is required");
  return new URL(path, `${base.replace(/\/$/, "")}/`);
}

async function canvasJsonResponse(url: URL, accessToken: string): Promise<Response> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    // An unresponsive Canvas must fail the request instead of hanging an SSR
    // request (and its worker) forever.
    signal: AbortSignal.timeout(CANVAS_REQUEST_TIMEOUT_MS),
  });
  // Older Canvas versions also use 403 for throttling. Only a known scope
  // error warrants reconnecting; don't propagate an arbitrary error body.
  if (response.status === 403) {
    const body = canvasErrorsSchema.safeParse(await response.json().catch(() => null));
    if (body.success && body.data.errors.some(({ message }) => message === INSUFFICIENT_SCOPES)) {
      throw new CanvasApiError(INSUFFICIENT_SCOPES, 403);
    }
  }
  if (!response.ok) {
    throw new CanvasApiError(`Canvas request failed with ${response.status}`, response.status);
  }
  return response;
}

async function canvasJson(url: URL, accessToken: string): Promise<unknown> {
  return (await canvasJsonResponse(url, accessToken)).json();
}

function canvasOAuthConfig() {
  const clientId = process.env.CANVAS_CLIENT_ID;
  const clientSecret = process.env.CANVAS_CLIENT_SECRET;
  const baseUrl = process.env.CANVAS_BASE_URL;
  if (!clientId || !clientSecret || !baseUrl) {
    throw new Error("Canvas OAuth configuration is incomplete");
  }
  return { baseUrl, clientId, clientSecret };
}

/**
 * Canvas states the lifetime only for developer keys that expire tokens; a
 * missing `expires_in` means the token has no lifetime the portal can track.
 */
function tokenExpiry(expiresInSeconds: number | undefined): Date | null {
  return expiresInSeconds === undefined ? null : new Date(Date.now() + expiresInSeconds * 1000);
}

export async function exchangeCanvasCode(
  code: string,
  redirectUri: string,
): Promise<CanvasTokenPair> {
  const token = await requestCanvasCode({ ...canvasOAuthConfig(), code, redirectUri });
  // An authorization_code grant always carries a refresh token; a missing one
  // would leave the portal unable to renew the credential.
  if (token.refreshToken === undefined) {
    throw new CanvasApiError("Canvas token response did not include a refresh token", 502);
  }
  return {
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    expiresAt: tokenExpiry(token.expiresInSeconds),
  };
}

/**
 * Renew an access token with the stored refresh token. Confidential clients
 * never rotate the refresh token, so a response that omits it leaves the
 * stored one valid.
 */
export async function refreshCanvasCredential(refreshToken: string): Promise<CanvasTokenPair> {
  const token = await requestCanvasTokenRefresh({
    ...canvasOAuthConfig(),
    refreshToken,
    signal: AbortSignal.timeout(CANVAS_REQUEST_TIMEOUT_MS),
  });
  return {
    accessToken: token.accessToken,
    refreshToken: token.refreshToken ?? refreshToken,
    expiresAt: tokenExpiry(token.expiresInSeconds),
  };
}

export async function getCanvasTeacherProfile(accessToken: string): Promise<CanvasTeacherProfile> {
  const profile = profileSchema.parse(
    await canvasJson(canvasUrl("api/v1/users/self/profile"), accessToken),
  );
  const primaryEmail = profile.primary_email.trim().toLowerCase();
  return {
    id: profile.id,
    primaryEmail,
    displayName: profile.name ?? primaryEmail,
    sisUserId: profile.sis_user_id ?? null,
  };
}

export async function listCanvasTeacherCourses(
  accessToken: string,
): Promise<CanvasTeacherCourse[]> {
  const url = canvasUrl("api/v1/courses");
  url.searchParams.set("enrollment_state", "active");
  url.searchParams.append("include[]", "term");
  const courses = [];
  let nextUrl: URL | null = url;
  let pages = 0;
  while (nextUrl) {
    if (pages >= MAX_COURSE_PAGES) {
      logger.warn(
        { maxPages: MAX_COURSE_PAGES, fetched: courses.length },
        "canvas_course_list_truncated",
      );
      break;
    }
    const response = await canvasJsonResponse(nextUrl, accessToken);
    courses.push(...z.array(courseSchema).parse(await response.json()));
    pages += 1;
    const next = response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/i)?.[1];
    nextUrl = next ? new URL(next) : null;
  }
  return courses
    .filter((course) =>
      course.enrollments?.some(
        (enrollment) => enrollment.type === "teacher" && enrollment.enrollment_state !== "inactive",
      ),
    )
    .filter((course) => !["completed", "deleted"].includes(course.workflow_state))
    .map((course) => ({
      id: course.id,
      name: course.name,
      code: course.course_code,
      sisCourseId: course.sis_course_id?.trim() || null,
      workflowState: course.workflow_state,
      termId: course.term ? String(course.term.id) : null,
      termName: course.term?.name ?? null,
    }));
}
