import { z } from "zod";

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive().optional(),
});
const profileSchema = z.object({
  id: z.number(),
  primary_email: z.string().email(),
  name: z.string().min(1).optional(),
  // Present when any current/concluded teacher enrollment grants read_sis;
  // silently omitted when SIS data is not readable for the caller.
  sis_user_id: z.string().min(1).optional(),
});
const courseSchema = z.object({
  id: z.number(),
  name: z.string(),
  course_code: z.string(),
  workflow_state: z.string(),
  term: z.object({ id: z.union([z.string(), z.number()]), name: z.string() }).optional(),
  enrollments: z
    .array(z.object({ type: z.string(), enrollment_state: z.string().optional() }))
    .optional(),
});

export interface CanvasTokenPair {
  accessToken: string;
  refreshToken: string;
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
  workflowState: string;
  termId: string | null;
  termName: string | null;
}
export class CanvasRequestError extends Error {
  constructor(readonly status: number) {
    super(`Canvas request failed with ${status}`);
    this.name = "CanvasRequestError";
  }
}

function canvasUrl(path: string): URL {
  const base = process.env.CANVAS_BASE_URL;
  if (!base) throw new Error("CANVAS_BASE_URL is required");
  return new URL(path, `${base.replace(/\/$/, "")}/`);
}

async function canvasJsonResponse(url: URL, accessToken: string): Promise<Response> {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw new CanvasRequestError(response.status);
  return response;
}

async function canvasJson(url: URL, accessToken: string): Promise<unknown> {
  return (await canvasJsonResponse(url, accessToken)).json();
}

export async function exchangeCanvasCode(
  code: string,
  redirectUri: string,
): Promise<CanvasTokenPair> {
  const clientId = process.env.CANVAS_CLIENT_ID;
  const clientSecret = process.env.CANVAS_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Canvas OAuth configuration is incomplete");
  const response = await fetch(canvasUrl("login/oauth2/token"), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    }),
  });
  // Surface the HTTP status: an invalid_grant here almost always means the
  // redirect_uri drifted between the authorization request and this exchange.
  if (!response.ok) throw new CanvasRequestError(response.status);
  const token = tokenSchema.parse(await response.json());
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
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
  url.searchParams.append("include[]", "total_scores");
  const courses = [];
  let nextUrl: URL | null = url;
  while (nextUrl) {
    const response = await canvasJsonResponse(nextUrl, accessToken);
    courses.push(...z.array(courseSchema).parse(await response.json()));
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
      workflowState: course.workflow_state,
      termId: course.term ? String(course.term.id) : null,
      termName: course.term?.name ?? null,
    }));
}
