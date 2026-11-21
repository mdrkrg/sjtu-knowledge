import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpCanvasClient } from "./canvas-http.ts";

const BASE = "https://canvas.test";
const TOKEN = "teacher-token";

function mockFetch(body: unknown, status = 200, headers: Record<string, string> = {}): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers })),
  );
}

/**
 * Canvas returns an included field only when the request carries the matching
 * include[]; this strips the omitted fields (email and sis_user_id on the
 * nested user object) from the response body.
 */
function withoutUnrequestedIncludes(body: unknown, url: URL): unknown {
  const includes = new Set(url.searchParams.getAll("include[]"));
  return JSON.parse(JSON.stringify(body), (key, value) => {
    if (key === "email" && !includes.has("email")) return undefined;
    if (key === "sis_user_id" && !includes.has("sis_user_id")) return undefined;
    return value;
  });
}

function canvasRequestUrl(input: string | URL | Request): URL {
  return new URL(input instanceof Request ? input.url : String(input));
}

function mockCanvasFetch(body: unknown, status = 200, headers: Record<string, string> = {}): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const url = canvasRequestUrl(input);
      return new Response(JSON.stringify(withoutUnrequestedIncludes(body, url)), {
        status,
        headers,
      });
    }),
  );
}

/**
 * One page per call, in order, so a test can drive Link-header pagination;
 * calls past the last page repeat it (without a Link, so the loop ends).
 */
function mockCanvasFetchPages(pages: Array<{ body: unknown; link?: string }>): void {
  let call = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const page = pages[Math.min(call, pages.length - 1)];
      call += 1;
      const url = canvasRequestUrl(input);
      return new Response(JSON.stringify(withoutUnrequestedIncludes(page?.body ?? [], url)), {
        status: 200,
        headers: page?.link === undefined ? {} : { link: page.link },
      });
    }),
  );
}

function fetchMock(): ReturnType<typeof vi.fn> {
  return vi.mocked(globalThis.fetch);
}

function capturedRequest(): Request {
  const [input, init] = fetchMock().mock.calls[0] as [string | URL, RequestInit | undefined];
  return new Request(input, init);
}

function capturedRequestUrl(callIndex: number): string {
  const [input, init] = fetchMock().mock.calls[callIndex] as [
    string | URL,
    RequestInit | undefined,
  ];
  return new Request(input, init).url;
}

function makeClient(): HttpCanvasClient {
  return new HttpCanvasClient(BASE, "client-id", "client-secret");
}

describe("HttpCanvasClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads a course with its term and workflow state", async () => {
    mockFetch({ id: 101, workflow_state: "available", term: { id: 7 } });
    const course = await makeClient().getCourse(101, TOKEN);

    expect(course).toEqual({ id: 101, workflowState: "available" });
    const request = capturedRequest();
    expect(request.url).toBe(
      `${BASE}/api/v1/courses/101?include%5B%5D=term&include%5B%5D=lti_context_id`,
    );
    expect(request.headers.get("authorization")).toBe("Bearer teacher-token");
  });

  it("captures the lti context id when Canvas returns one", async () => {
    mockFetch({ id: 101, workflow_state: "available", lti_context_id: "abc123def456" });
    const course = await makeClient().getCourse(101, TOKEN);
    expect(course).toEqual({
      id: 101,
      workflowState: "available",
      ltiContextId: "abc123def456",
    });
  });

  it("captures the SIS course id when the caller can read SIS data", async () => {
    mockFetch({ id: 101, workflow_state: "available", sis_course_id: " SIS-2026-101 " });
    const course = await makeClient().getCourse(101, TOKEN);
    expect(course).toEqual({
      id: 101,
      workflowState: "available",
      sisCourseId: "SIS-2026-101",
    });
  });

  it("omits a null or blank SIS course id", async () => {
    mockFetch({ id: 101, workflow_state: "available", sis_course_id: null });
    await expect(makeClient().getCourse(101, TOKEN)).resolves.toEqual({
      id: 101,
      workflowState: "available",
    });

    mockFetch({ id: 101, workflow_state: "available", sis_course_id: "  " });
    await expect(makeClient().getCourse(101, TOKEN)).resolves.toEqual({
      id: 101,
      workflowState: "available",
    });
  });

  it("maps a missing course to a CanvasApiError with status 404", async () => {
    mockFetch({ errors: [{ message: "not found" }] }, 404);
    await expect(makeClient().getCourse(101, TOKEN)).rejects.toMatchObject({
      name: "CanvasApiError",
      status: 404,
    });
  });

  it("lists teachers with email and sis user id includes", async () => {
    mockCanvasFetch([
      { user: { email: "teacher@sjtu.edu.cn", sis_user_id: "1001" } },
      { user: { email: "co@sjtu.edu.cn" } },
    ]);
    const teachers = await makeClient().listTeachers(101, TOKEN);

    expect(teachers).toEqual([
      { email: "teacher@sjtu.edu.cn", sisUserId: "1001" },
      { email: "co@sjtu.edu.cn" },
    ]);
    const request = capturedRequest();
    expect(request.url).toContain("/api/v1/courses/101/enrollments");
    expect(request.url).toContain("type%5B%5D=TeacherEnrollment");
    expect(request.url).toContain("per_page=100");
    expect(request.url).toContain("include%5B%5D=email");
    expect(request.url).toContain("include%5B%5D=sis_user_id");
  });

  it("maps a teacher enrollment with a sis id but no email", async () => {
    mockCanvasFetch([{ user: { sis_user_id: "2002" } }]);
    const teachers = await makeClient().listTeachers(101, TOKEN);

    expect(teachers).toEqual([{ sisUserId: "2002" }]);
  });

  it("treats a null or empty Canvas sis user id as missing", async () => {
    mockCanvasFetch([
      { user: { email: "teacher@sjtu.edu.cn", sis_user_id: null } },
      { user: { email: "co@sjtu.edu.cn", sis_user_id: "" } },
    ]);
    const teachers = await makeClient().listTeachers(101, TOKEN);

    expect(teachers).toEqual([{ email: "teacher@sjtu.edu.cn" }, { email: "co@sjtu.edu.cn" }]);
  });

  it("pages the teacher list through the Link header", async () => {
    mockCanvasFetchPages([
      {
        body: [{ user: { email: "t1@sjtu.edu.cn" } }],
        link: `<${BASE}/api/v1/courses/101/enrollments?page=2&type%5B%5D=TeacherEnrollment&include%5B%5D=email&include%5B%5D=sis_user_id&per_page=100>; rel="next"`,
      },
      { body: [{ user: { sis_user_id: "2002" } }] },
    ]);

    const teachers = await makeClient().listTeachers(101, TOKEN);

    expect(teachers).toEqual([{ email: "t1@sjtu.edu.cn" }, { sisUserId: "2002" }]);
    expect(fetchMock().mock.calls).toHaveLength(2);
    expect(capturedRequestUrl(0)).toContain("per_page=100");
    expect(capturedRequestUrl(1)).toContain("page=2");
  });

  it("pages enrollments through the Link header", async () => {
    mockCanvasFetch([{ user: { email: "s1@sjtu.edu.cn" } }], 200, {
      link: `<${BASE}/api/v1/courses/101/enrollments?page=2&include%5B%5D=email&include%5B%5D=sis_user_id&per_page=100>; rel="next"`,
    });
    const client = makeClient();
    const first = await client.listEnrollments(101, null, TOKEN);

    expect(first.items).toEqual([{ email: "s1@sjtu.edu.cn" }]);
    expect(first.nextPage).toBe(
      `${BASE}/api/v1/courses/101/enrollments?page=2&include%5B%5D=email&include%5B%5D=sis_user_id&per_page=100`,
    );
    const firstRequest = capturedRequest();
    expect(firstRequest.url).toContain("per_page=100");
    expect(firstRequest.url).toContain("include%5B%5D=email");
    expect(firstRequest.url).toContain("include%5B%5D=sis_user_id");

    mockFetch([{ user: { email: "s2@sjtu.edu.cn" } }]);
    const second = await client.listEnrollments(101, first.nextPage, TOKEN);
    expect(second.items).toEqual([{ email: "s2@sjtu.edu.cn" }]);
    expect(second.nextPage).toBeNull();
    expect(capturedRequest().url).toBe(first.nextPage);
  });

  it("surfaces unauthorized responses as 401 CanvasApiErrors", async () => {
    mockFetch({ errors: [{ message: "expired" }] }, 401);
    await expect(makeClient().listEnrollments(101, null, TOKEN)).rejects.toMatchObject({
      name: "CanvasApiError",
      status: 401,
    });
  });

  it("refreshes the token through the OAuth token endpoint", async () => {
    mockFetch({ access_token: "fresh-access", refresh_token: "fresh-refresh" });
    const result = await makeClient().refreshToken("stored-refresh");

    expect(result).toEqual({ accessToken: "fresh-access", refreshToken: "fresh-refresh" });
    const request = capturedRequest();
    expect(request.url).toBe(`${BASE}/login/oauth2/token`);
    expect(request.method).toBe("POST");
    const body = new URLSearchParams(await request.text());
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("client_id")).toBe("client-id");
    expect(body.get("client_secret")).toBe("client-secret");
    expect(body.get("refresh_token")).toBe("stored-refresh");
  });

  it("keeps the stored refresh token when the response omits it", async () => {
    mockFetch({ access_token: "fresh-access" });
    const result = await makeClient().refreshToken("stored-refresh");
    expect(result).toEqual({ accessToken: "fresh-access" });
  });

  it("rejects a failed refresh with the response status", async () => {
    mockFetch({ error: "invalid_grant" }, 400);
    await expect(makeClient().refreshToken("bad")).rejects.toMatchObject({
      name: "CanvasApiError",
      status: 400,
    });
  });

  it("exchanges an authorization code for a token pair", async () => {
    mockFetch({ access_token: "code-access", refresh_token: "code-refresh" });
    const result = await makeClient().exchangeCode("auth-code", "urn:ietf:wg:oauth:2.0:oob");

    expect(result).toEqual({ accessToken: "code-access", refreshToken: "code-refresh" });
    const request = capturedRequest();
    expect(request.url).toBe(`${BASE}/login/oauth2/token`);
    expect(request.method).toBe("POST");
    const body = new URLSearchParams(await request.text());
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("client_id")).toBe("client-id");
    expect(body.get("client_secret")).toBe("client-secret");
    expect(body.get("code")).toBe("auth-code");
    expect(body.get("redirect_uri")).toBe("urn:ietf:wg:oauth:2.0:oob");
  });

  it("rejects a failed code exchange with the response status", async () => {
    mockFetch({ error: "invalid_grant" }, 400);
    await expect(makeClient().exchangeCode("bad", "oob")).rejects.toMatchObject({
      name: "CanvasApiError",
      status: 400,
    });
  });

  it("carries the per-call token on each request", async () => {
    mockFetch({ id: 101, workflow_state: "available" });
    const client = makeClient();
    await client.getCourse(101, "first-token");
    await client.getCourse(101, "second-token");
    const [first, second] = fetchMock().mock.calls as [string, RequestInit][];
    expect(new Request(first[0], first[1]).headers.get("authorization")).toBe("Bearer first-token");
    expect(new Request(second[0], second[1]).headers.get("authorization")).toBe(
      "Bearer second-token",
    );
  });

  it("aborts a request that stays open past the timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: Request | string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("The operation timed out.", "TimeoutError")),
            );
          }),
      ),
    );
    const client = new HttpCanvasClient(BASE, "client-id", "client-secret", 50);
    await expect(client.getCourse(101, TOKEN)).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
