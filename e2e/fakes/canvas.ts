import { createHmac, createPublicKey, createSign, generateKeyPairSync } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type FakeServer, type FakeServerOptions, json, startFakeServer } from "./support.ts";

/** The portal's LTI 1.3 developer key as the fake models it. */
export interface FakeCanvasLtiOptions {
  /** client_id of the portal's LTI 1.3 developer key. */
  clientId: string;
  /** The portal's OIDC login initiation URL (oidc_initiation_url). */
  loginInitiationUrl: string;
  /** target_link_uri registered on the developer key. */
  targetLinkUri: string;
}

export interface FakeCanvasOptions
  extends Pick<FakeServerOptions, "controlToken" | "requestLimit"> {
  port: number;
  /** OAuth client id of the single confidential developer key the fake models. */
  clientId: string;
  /** Secret Canvas compares against the presented client_secret. */
  clientSecret: string;
  /** LTI 1.3 platform surface (authorize_redirect, JWKS, user navigation). */
  lti?: FakeCanvasLtiOptions;
}

export interface FakeCanvasUserSeed {
  name: string;
  email: string;
  loginId: string;
  sisUserId?: string;
}

export interface FakeCanvasTermSeed {
  key: string;
  name: string;
  sisTermId?: string;
}

export interface FakeCanvasCourseSeed {
  key: string;
  name: string;
  code: string;
  /** Independent of the course code; absent on courses not linked to SIS. */
  sisCourseId?: string | null;
  termKey?: string;
  workflowState?: "unpublished" | "available" | "completed";
  teacherEmails: string[];
  studentEmails: string[];
}

/** Fixture world for seedCanvas, posted to /__test/seed. */
export interface FakeCanvasSeedSpec {
  users: FakeCanvasUserSeed[];
  terms?: FakeCanvasTermSeed[];
  courses: FakeCanvasCourseSeed[];
}

export interface FakeCanvasSeedResult {
  users: Array<{ id: number; email: string; sisUserId: string | null }>;
  terms: Array<{ id: number; key: string; name: string }>;
  courses: Array<{
    id: number;
    key: string;
    code: string;
    sisCourseId: string | null;
    ltiContextId: string | null;
  }>;
}

interface FakeCanvasUser {
  id: number;
  name: string;
  email: string;
  loginId: string;
  sisUserId: string | null;
}

interface FakeCanvasCourse {
  id: number;
  name: string;
  courseCode: string;
  sisCourseId: string | null;
  workflowState: string;
  ltiContextId: string | null;
  termId: number | null;
}

interface FakeCanvasTerm {
  id: number;
  key: string;
  name: string;
  sisTermId: string | null;
}

interface FakeCanvasEnrollment {
  id: number;
  courseId: number;
  userId: number;
  type: "TeacherEnrollment" | "StudentEnrollment";
  enrollmentState: "active" | "inactive";
}

/**
 * In-memory Canvas stand-in: OAuth provider (authorization_code +
 * refresh_token grants), profile, courses, and enrollments endpoints used by
 * the portal and daemon. Login auto-approves as the currently configured
 * user (settable via POST /__test/config).
 */
class FakeCanvasState {
  private userSeq = 0;
  private courseSeq = 0;
  private termSeq = 0;
  private enrollmentSeq = 0;
  private tokenSeq = 0;

  readonly users = new Map<number, FakeCanvasUser>();
  readonly courses = new Map<number, FakeCanvasCourse>();
  readonly terms = new Map<number, FakeCanvasTerm>();
  readonly enrollments = new Map<number, FakeCanvasEnrollment>();
  readonly oauthCodes = new Map<
    string,
    { userId: number; clientId: string; redirectUri: string }
  >();
  readonly accessTokens = new Map<string, number>();
  readonly refreshTokens = new Map<string, number>();
  loginAsUserId: number | null = null;

  reset(): void {
    this.userSeq = 0;
    this.courseSeq = 0;
    this.termSeq = 0;
    this.enrollmentSeq = 0;
    this.tokenSeq = 0;
    this.users.clear();
    this.courses.clear();
    this.terms.clear();
    this.enrollments.clear();
    this.oauthCodes.clear();
    this.accessTokens.clear();
    this.refreshTokens.clear();
    this.loginAsUserId = null;
  }

  /** Append the fixture world (seed does not replace); returns the created ids. */
  seed(spec: FakeCanvasSeedSpec): FakeCanvasSeedResult {
    const userIdByEmail = new Map<string, number>();
    const users: FakeCanvasSeedResult["users"] = [];
    for (const seed of spec.users) {
      const id = ++this.userSeq;
      const user: FakeCanvasUser = {
        id,
        name: seed.name,
        email: seed.email,
        loginId: seed.loginId,
        sisUserId: seed.sisUserId ?? null,
      };
      this.users.set(id, user);
      userIdByEmail.set(seed.email, id);
      users.push({ id, email: user.email, sisUserId: user.sisUserId });
    }

    const termIdByKey = new Map<string, number>();
    const terms: FakeCanvasSeedResult["terms"] = [];
    for (const seed of spec.terms ?? []) {
      const id = ++this.termSeq;
      this.terms.set(id, {
        id,
        key: seed.key,
        name: seed.name,
        sisTermId: seed.sisTermId ?? null,
      });
      termIdByKey.set(seed.key, id);
      terms.push({ id, key: seed.key, name: seed.name });
    }

    const courses: FakeCanvasSeedResult["courses"] = [];
    for (const seed of spec.courses) {
      const id = ++this.courseSeq;
      const course: FakeCanvasCourse = {
        id,
        name: seed.name,
        courseCode: seed.code,
        sisCourseId: seed.sisCourseId ?? null,
        workflowState: seed.workflowState ?? "available",
        ltiContextId: ltiContextIdFor(id),
        termId: seed.termKey ? (termIdByKey.get(seed.termKey) ?? null) : null,
      };
      this.courses.set(id, course);
      for (const email of seed.teacherEmails)
        this.addEnrollment(id, userIdByEmail, email, "TeacherEnrollment");
      for (const email of seed.studentEmails)
        this.addEnrollment(id, userIdByEmail, email, "StudentEnrollment");
      courses.push({
        id,
        key: seed.key,
        code: seed.code,
        sisCourseId: course.sisCourseId,
        ltiContextId: course.ltiContextId,
      });
    }

    if (this.loginAsUserId === null) {
      this.loginAsUserId = this.firstTeacherId() ?? this.firstUserId();
    }
    return { users, terms, courses };
  }

  private addEnrollment(
    courseId: number,
    userIdByEmail: Map<string, number>,
    email: string,
    type: FakeCanvasEnrollment["type"],
  ): void {
    const userId = userIdByEmail.get(email);
    if (userId === undefined) {
      throw new Error(`seed references unknown user email ${email}`);
    }
    const id = ++this.enrollmentSeq;
    this.enrollments.set(id, { id, courseId, userId, type, enrollmentState: "active" });
  }

  private firstTeacherId(): number | null {
    for (const enrollment of this.enrollments.values()) {
      if (enrollment.type === "TeacherEnrollment") return enrollment.userId;
    }
    return null;
  }

  private firstUserId(): number | null {
    return this.users.keys().next().value ?? null;
  }

  enrollmentsOfUser(userId: number): FakeCanvasEnrollment[] {
    return [...this.enrollments.values()].filter(
      (enrollment) => enrollment.userId === userId && enrollment.enrollmentState === "active",
    );
  }

  enrollmentsOfCourse(courseId: number, types: string[] | null): FakeCanvasEnrollment[] {
    return [...this.enrollments.values()].filter(
      (enrollment) =>
        enrollment.courseId === courseId && (types === null || types.includes(enrollment.type)),
    );
  }

  issueTokens(userId: number): { accessToken: string; refreshToken: string } {
    this.tokenSeq += 1;
    const accessToken = `fake-canvas-at-${this.tokenSeq}`;
    const refreshToken = `fake-canvas-rt-${this.tokenSeq}`;
    this.accessTokens.set(accessToken, userId);
    this.refreshTokens.set(refreshToken, userId);
    return { accessToken, refreshToken };
  }

  userFromBearer(request: IncomingMessage): FakeCanvasUser | null {
    const header = request.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
    const userId = this.accessTokens.get(header.slice("Bearer ".length));
    if (userId === undefined) return null;
    return this.users.get(userId) ?? null;
  }
}

/** Mirror Canvas: HMAC-SHA1 of the asset string under the shard encryption key. */
function ltiContextIdFor(courseId: number): string {
  return createHmac("sha1", "lti-e2e-shard-encryption-key")
    .update(`course_${courseId}`)
    .digest("hex");
}

function searchParamsArray(url: URL, key: string): string[] {
  return url.searchParams.getAll(key);
}

/** Start the fake Canvas server: OAuth provider and the REST surface the portal and daemon call. */
export async function startFakeCanvas(options: FakeCanvasOptions): Promise<FakeServer> {
  const state = new FakeCanvasState();
  // Platform-side LTI signing keys; generated once per fake instance and
  // published at /api/lti/security/jwks for the portal's id_token verification.
  const ltiKeys = options.lti
    ? generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
      })
    : null;

  return startFakeServer({
    name: "canvas",
    port: options.port,
    controlToken: options.controlToken,
    requestLimit: options.requestLimit,
    onReset: () => state.reset(),
    handle: async (request: IncomingMessage, response: ServerResponse, body) => {
      // Build URLs against the request's Host so pagination Link headers carry
      // the real host:port; callers resolve them as absolute next-page URLs.
      const host = request.headers.host ?? `127.0.0.1:${options.port}`;
      const url = new URL(request.url ?? "/", `http://${host}`);
      const pathname = url.pathname;
      const method = request.method ?? "GET";

      if (pathname === "/__test/seed" && method === "POST") {
        try {
          const result = state.seed((body ?? {}) as FakeCanvasSeedSpec);
          json(response, 200, result);
        } catch (error) {
          json(response, 400, { error: String(error) });
        }
        return;
      }

      if (pathname === "/__test/enrollments/drop" && method === "POST") {
        // Drop (delete) one user's enrollments in a course: the roster sweep
        // models a drop as absence from the enrollments listing.
        const input = (body ?? {}) as { courseId?: number; userEmail?: string };
        if (typeof input.courseId !== "number" || typeof input.userEmail !== "string") {
          json(response, 400, { error: "courseId and userEmail are required" });
          return;
        }
        const email = input.userEmail.trim().toLowerCase();
        const userId = [...state.users.values()].find(
          (candidate) => candidate.email.toLowerCase() === email,
        )?.id;
        let dropped = 0;
        if (userId !== undefined) {
          for (const [id, enrollment] of state.enrollments) {
            if (enrollment.courseId === input.courseId && enrollment.userId === userId) {
              state.enrollments.delete(id);
              dropped += 1;
            }
          }
        }
        json(response, 200, { ok: true, dropped });
        return;
      }

      if (pathname === "/__test/config" && method === "POST") {
        const input = (body ?? {}) as { loginAsUserId?: number | null };
        state.loginAsUserId = input.loginAsUserId ?? null;
        json(response, 200, { ok: true, loginAsUserId: state.loginAsUserId });
        return;
      }

      if (pathname === "/__test/state" && method === "GET") {
        json(response, 200, {
          users: [...state.users.values()],
          courses: [...state.courses.values()],
          enrollments: [...state.enrollments.values()],
        });
        return;
      }

      if (pathname === "/login/oauth2/auth" && method === "GET") {
        handleAuthorize(state, options, response, url);
        return;
      }

      if (pathname === "/login/oauth2/token" && method === "POST") {
        handleTokenEndpoint(state, options, request, response, body);
        return;
      }

      if (options.lti && ltiKeys && pathname === "/api/lti/security/jwks" && method === "GET") {
        json(response, 200, ltiPlatformJwks(ltiKeys.publicKey));
        return;
      }

      if (
        options.lti &&
        ltiKeys &&
        pathname === "/api/lti/authorize_redirect" &&
        (method === "GET" || method === "POST")
      ) {
        handleLtiAuthorizeRedirect(
          state,
          options,
          ltiKeys.privateKey,
          request,
          response,
          url,
          body,
        );
        return;
      }

      if (options.lti && pathname === "/user-navigation/portal" && method === "GET") {
        // The user navigation placement: Canvas auto-submits the OIDC
        // login initiation to the tool. `?deployment=legacy` drops the
        // deployment field to model Canvas builds before 2023-03-20.
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(
          userNavigationPage(state, options, request, url.searchParams.get("deployment")),
        );
        return;
      }

      if (pathname.startsWith("/api/v1/")) {
        handleApi(state, request, response, pathname, method, url);
        return;
      }
    },
  });
}

/**
 * 401 with the Canvas OAuth challenge, mirroring
 * Canvas::OAuth::RequestError#to_render_data for invalid_client_id
 * ("unknown client") and invalid_client_secret ("invalid client").
 */
function invalidClient(response: ServerResponse, description: string): void {
  response.writeHead(401, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "WWW-Authenticate": "Canvas OAuth 2.0",
  });
  response.end(JSON.stringify({ error: "invalid_client", error_description: description }));
}

/** HTTP Basic credentials, split on the first colon like Canvas does. */
function basicCredentials(request: IncomingMessage): { user: string; password: string } | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Basic ")) return null;
  const decoded = Buffer.from(header.slice("Basic ".length), "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator < 0) return null;
  return { user: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
}

function handleAuthorize(
  state: FakeCanvasState,
  options: FakeCanvasOptions,
  response: ServerResponse,
  url: URL,
): void {
  // Canvas::OAuth::GrantTypes::BaseType#validate_client_id_and_secret runs
  // for the whole provider, so an unknown client dies at the authorize step.
  if ((url.searchParams.get("client_id") ?? "") !== options.clientId) {
    invalidClient(response, "unknown client");
    return;
  }
  const redirectUri = url.searchParams.get("redirect_uri");
  const oauthState = url.searchParams.get("state") ?? "";
  const userId = state.loginAsUserId;
  if (!redirectUri || userId === null || !state.users.has(userId)) {
    json(response, 500, { error: "fake canvas: no logged-in user configured" });
    return;
  }
  const code = `fake-code-${state.oauthCodes.size + 1}`;
  state.oauthCodes.set(code, {
    userId,
    clientId: url.searchParams.get("client_id") ?? "",
    redirectUri,
  });
  const separator = redirectUri.includes("?") ? "&" : "?";
  const location = `${redirectUri}${separator}code=${encodeURIComponent(code)}&state=${encodeURIComponent(oauthState)}`;
  response.writeHead(302, { Location: location, "Cache-Control": "no-store" });
  response.end();
}

function handleTokenEndpoint(
  state: FakeCanvasState,
  options: FakeCanvasOptions,
  request: IncomingMessage,
  response: ServerResponse,
  body: unknown,
): void {
  const input = (body ?? {}) as Record<string, string>;
  // Canvas validates client_id + client_secret before the grant type and
  // accepts either body params or HTTP Basic (oauth2_provider_controller.rb).
  const basic = basicCredentials(request);
  const clientId = input.client_id || basic?.user || "";
  const clientSecret = input.client_secret || basic?.password;
  if (clientId !== options.clientId) {
    invalidClient(response, "unknown client");
    return;
  }
  if (clientSecret !== options.clientSecret) {
    invalidClient(response, "invalid client");
    return;
  }
  const grantType = input.grant_type;
  if (grantType === "authorization_code") {
    const issued = state.oauthCodes.get(input.code ?? "");
    if (
      !issued ||
      (input.client_id !== undefined && issued.clientId !== input.client_id) ||
      (input.redirect_uri !== undefined && issued.redirectUri !== input.redirect_uri)
    ) {
      json(response, 400, { error: "invalid_grant" });
      return;
    }
    state.oauthCodes.delete(input.code ?? "");
    const tokens = state.issueTokens(issued.userId);
    const user = state.users.get(issued.userId);
    json(response, 200, {
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      token_type: "Bearer",
      expires_in: 3600,
      user: user ? { id: user.id, name: user.name } : null,
    });
    return;
  }
  if (grantType === "refresh_token") {
    const userId = state.refreshTokens.get(input.refresh_token ?? "");
    if (userId === undefined) {
      json(response, 400, { error: "invalid_grant" });
      return;
    }
    // Confidential clients do not rotate the refresh token.
    // Evidence: canvas-lms lib/canvas/oauth/token.rb:143, grant_types/refresh_token.rb:36.
    const tokens = state.issueTokens(userId);
    json(response, 200, {
      access_token: tokens.accessToken,
      token_type: "Bearer",
      expires_in: 3600,
    });
    return;
  }
  json(response, 400, { error: "unsupported_grant_type" });
}

function handleApi(
  state: FakeCanvasState,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  method: string,
  url: URL,
): void {
  if (method !== "GET") {
    json(response, 404, { error: "fake canvas: unhandled method" });
    return;
  }
  const user = state.userFromBearer(request);
  if (!user) {
    json(response, 401, { errors: [{ message: "Invalid access token" }] });
    return;
  }
  const segments = pathname
    .replace(/^\/api\/v1\//, "")
    .split("/")
    .filter(Boolean);

  if (pathname === "/api/v1/users/self/profile") {
    json(response, 200, {
      id: user.id,
      name: user.name,
      primary_email: user.email,
      login_id: user.loginId,
      ...(user.sisUserId ? { sis_user_id: user.sisUserId } : {}),
    });
    return;
  }

  if (segments[0] === "courses" && segments.length === 1) {
    handleCourseList(state, response, user, url);
    return;
  }

  if (segments[0] === "courses" && segments.length === 2) {
    const course = findCourse(state, decodeURIComponent(segments[1]));
    if (!course) {
      json(response, 404, { errors: [{ message: "Course not found" }] });
      return;
    }
    json(response, 200, courseJson(state, course, url));
    return;
  }

  if (segments[0] === "courses" && segments.length === 3 && segments[2] === "enrollments") {
    const course = findCourse(state, decodeURIComponent(segments[1]));
    if (!course) {
      json(response, 404, { errors: [{ message: "Course not found" }] });
      return;
    }
    handleEnrollmentList(state, response, course, url);
    return;
  }

  if (segments[0] === "users" && segments.length === 2 && segments[1].startsWith("sis_user_id:")) {
    const sis = decodeURIComponent(segments[1].slice("sis_user_id:".length));
    const found = [...state.users.values()].find((candidate) => candidate.sisUserId === sis);
    if (!found) {
      json(response, 404, { errors: [{ message: "User not found" }] });
      return;
    }
    json(response, 200, userJson(found));
    return;
  }
}

function handleCourseList(
  state: FakeCanvasState,
  response: ServerResponse,
  user: FakeCanvasUser,
  url: URL,
): void {
  const enrollmentState = url.searchParams.get("enrollment_state");
  const includes = searchParamsArray(url, "include[]");
  const matched: FakeCanvasCourse[] = [];
  for (const enrollment of state.enrollmentsOfUser(user.id)) {
    if (enrollmentState && enrollment.enrollmentState !== enrollmentState) continue;
    const course = state.courses.get(enrollment.courseId);
    if (course) matched.push(course);
  }
  // Canvas paginates this endpoint like every other index (default 10 per
  // page) and advertises the next page through the Link header.
  const perPageRaw = Number(url.searchParams.get("per_page") ?? "10");
  const pageRaw = Number(url.searchParams.get("page") ?? "1");
  const perPage = Number.isSafeInteger(perPageRaw) && perPageRaw > 0 ? perPageRaw : 10;
  const page = Number.isSafeInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const courses = matched
    .slice((page - 1) * perPage, page * perPage)
    .map((course) => courseListJson(state, course, user, includes));
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
  };
  if (page * perPage < matched.length) {
    const nextUrl = new URL(url.href);
    nextUrl.searchParams.set("page", String(page + 1));
    headers.Link = `<${nextUrl.href}>; rel="next"`;
  }
  response.writeHead(200, headers);
  response.end(JSON.stringify(courses));
}

function courseListJson(
  state: FakeCanvasState,
  course: FakeCanvasCourse,
  user: FakeCanvasUser,
  includes: string[],
): Record<string, unknown> {
  const enrollments = state
    .enrollmentsOfUser(user.id)
    .filter((enrollment) => enrollment.courseId === course.id);
  return {
    id: course.id,
    name: course.name,
    course_code: course.courseCode,
    sis_course_id: course.sisCourseId,
    workflow_state: course.workflowState,
    ...(includes.includes("term") && course.termId
      ? { term: termJson(state.terms.get(course.termId)) }
      : {}),
    enrollments: enrollments.map((enrollment) => ({
      id: enrollment.id,
      // Canvas course JSON uses the lowercase enrollment type here.
      type: enrollment.type === "TeacherEnrollment" ? "teacher" : "student",
      role: enrollment.type,
      enrollment_state: enrollment.enrollmentState,
    })),
  };
}

function courseJson(
  state: FakeCanvasState,
  course: FakeCanvasCourse,
  url: URL,
): Record<string, unknown> {
  const includes = searchParamsArray(url, "include[]");
  return {
    id: course.id,
    name: course.name,
    course_code: course.courseCode,
    sis_course_id: course.sisCourseId,
    workflow_state: course.workflowState,
    ...(includes.includes("term") && course.termId
      ? { term: termJson(state.terms.get(course.termId)) }
      : {}),
    // Generic attribute passthrough, like the real courses API.
    ...(includes.includes("lti_context_id") && course.ltiContextId
      ? { lti_context_id: course.ltiContextId }
      : {}),
  };
}

function termJson(term: FakeCanvasTerm | undefined): Record<string, unknown> | null {
  if (!term) return null;
  return {
    id: term.id,
    name: term.name,
    ...(term.sisTermId ? { sis_term_id: term.sisTermId } : {}),
  };
}

function userJson(user: FakeCanvasUser): Record<string, unknown> {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    login_id: user.loginId,
    ...(user.sisUserId ? { sis_user_id: user.sisUserId } : {}),
  };
}

function findCourse(state: FakeCanvasState, idOrSis: string): FakeCanvasCourse | null {
  if (idOrSis.startsWith("sis_course_id:")) {
    const sisId = idOrSis.slice("sis_course_id:".length);
    return [...state.courses.values()].find((course) => course.sisCourseId === sisId) ?? null;
  }
  const id = Number(idOrSis);
  return Number.isSafeInteger(id) ? (state.courses.get(id) ?? null) : null;
}

function handleEnrollmentList(
  state: FakeCanvasState,
  response: ServerResponse,
  course: FakeCanvasCourse,
  url: URL,
): void {
  const types = searchParamsArray(url, "type[]");
  const includes = searchParamsArray(url, "include[]");
  const perPage = Number(url.searchParams.get("per_page") ?? "100");
  const page = Number(url.searchParams.get("page") ?? "1");
  const matched = state.enrollmentsOfCourse(course.id, types.length > 0 ? types : null);
  const pageSize = Number.isSafeInteger(perPage) && perPage > 0 ? perPage : 100;
  const currentPage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const slice = matched.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const records = slice.map((enrollment) => {
    const enrolled = state.users.get(enrollment.userId);
    return {
      id: enrollment.id,
      course_id: course.id,
      user_id: enrollment.userId,
      type: enrollment.type,
      role: enrollment.type,
      enrollment_state: enrollment.enrollmentState,
      user: enrolled
        ? {
            id: enrolled.id,
            name: enrolled.name,
            login_id: enrolled.loginId,
            ...(includes.includes("email") ? { email: enrolled.email } : {}),
            ...(includes.includes("sis_user_id") && enrolled.sisUserId
              ? { sis_user_id: enrolled.sisUserId }
              : {}),
          }
        : null,
    };
  });
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
  };
  if (currentPage * pageSize < matched.length) {
    const nextUrl = new URL(url.href);
    nextUrl.searchParams.set("page", String(currentPage + 1));
    headers.Link = `<${nextUrl.href}>; rel="next"`;
  }
  response.writeHead(200, headers);
  response.end(JSON.stringify(records));
}

const LTI_PLATFORM_KID = "canvas-e2e-lti-key-1";
const LTI_DEPLOYMENT_ID = "1:e2e-portal-deployment";

function escapeHtmlAttribute(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch;
  });
}

function ltiPlatformJwks(publicKeyPem: string): { keys: unknown[] } {
  const jwk = createPublicKey(publicKeyPem).export({ format: "jwk" }) as Record<string, unknown>;
  return { keys: [{ ...jwk, kid: LTI_PLATFORM_KID, alg: "RS256", use: "sig" }] };
}

function signLtiIdToken(privateKeyPem: string, claims: Record<string, unknown>): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", kid: LTI_PLATFORM_KID, typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(privateKeyPem, "base64url")}`;
}

/** Auto-submitting form_post page, the response mode Canvas uses for launches. */
function formPostPage(action: string, fields: Record<string, string>): string {
  const inputs = Object.entries(fields)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtmlAttribute(name)}" value="${escapeHtmlAttribute(value)}"/>`,
    )
    .join("");
  return `<!doctype html><html><head><title>Redirecting</title></head>
<body onload="document.forms[0].submit()">
<form method="post" action="${escapeHtmlAttribute(action)}">${inputs}
<noscript><button type="submit">Continue</button></noscript></form></body></html>`;
}

/**
 * The user navigation placement page: auto-submits the OIDC third-party
 * initiated login to the portal. `legacy` models Canvas builds before
 * 2023-03-20 by omitting the deployment field entirely.
 */
function userNavigationPage(
  state: FakeCanvasState,
  options: FakeCanvasOptions,
  request: IncomingMessage,
  deployment: string | null,
): string {
  const lti = options.lti;
  if (!lti) return "";
  const host = request.headers.host ?? `127.0.0.1:${options.port}`;
  const iss = `http://${host}`;
  const userId = state.loginAsUserId;
  const fields: Record<string, string> = {
    iss,
    client_id: lti.clientId,
    login_hint: userId === null ? "" : String(userId),
    target_link_uri: lti.targetLinkUri,
    lti_message_hint: "e2e-message-hint",
  };
  if (deployment !== "legacy") fields.lti_deployment_id = LTI_DEPLOYMENT_ID;
  return formPostPage(lti.loginInitiationUrl, fields);
}

/** Canvas POST/GET /api/lti/authorize_redirect: issue the signed id_token. */
function handleLtiAuthorizeRedirect(
  state: FakeCanvasState,
  options: FakeCanvasOptions,
  ltiPrivateKeyPem: string,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  body: unknown,
): void {
  const lti = options.lti;
  if (!lti) return;
  const params = new URLSearchParams(url.searchParams);
  if (body && typeof body === "object") {
    for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
      params.set(key, String(value));
    }
  }
  const clientId = params.get("client_id") ?? "";
  if (clientId !== lti.clientId) {
    json(response, 401, { error: "unauthorized_client" });
    return;
  }
  const redirectUri = params.get("redirect_uri") ?? "";
  const stateParam = params.get("state") ?? "";
  const userId = state.loginAsUserId;
  const user = userId === null ? undefined : state.users.get(userId);
  if (!redirectUri || !user) {
    json(response, 500, { error: "fake canvas: no logged-in user configured" });
    return;
  }
  const host = request.headers.host ?? `127.0.0.1:${options.port}`;
  const now = Math.floor(Date.now() / 1000);
  const custom: Record<string, string> = { user_id: String(user.id) };
  if (user.sisUserId) custom.sis_user_id = user.sisUserId;
  const idToken = signLtiIdToken(ltiPrivateKeyPem, {
    iss: `http://${host}`,
    aud: clientId,
    sub: `fake-lti-sub-${user.id}`,
    exp: now + 300,
    iat: now,
    nonce: params.get("nonce") ?? "",
    name: user.name,
    given_name: user.name,
    // family_name is deliberately omitted: Canvas drops the whole claim when
    // the user's last name is empty, which the portal's patch must tolerate.
    email: user.email,
    "https://purl.imsglobal.org/spec/lti/claim/message_type": "LtiResourceLinkRequest",
    "https://purl.imsglobal.org/spec/lti/claim/version": "1.3.0",
    "https://purl.imsglobal.org/spec/lti/claim/deployment_id": LTI_DEPLOYMENT_ID,
    "https://purl.imsglobal.org/spec/lti/claim/target_link_uri":
      params.get("target_link_uri") ?? lti.targetLinkUri,
    "https://purl.imsglobal.org/spec/lti/claim/custom": custom,
  });
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(formPostPage(redirectUri, { id_token: idToken, state: stateParam }));
}
