import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasApiError } from "../canvas.ts";
import { CanvasAdminClient } from "./admin.ts";

const BASE = "https://canvas.test";

let captured: Request[] = [];
let bodies: string[] = [];

function mockFetch(body: unknown, status = 200): void {
  captured = [];
  bodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
      const request = new Request(input, init);
      bodies.push(await request.text());
      captured.push(request);
      return new Response(JSON.stringify(body), { status });
    }),
  );
}

function capturedRequest(): Request {
  return captured[0]!;
}

function capturedBody(): unknown {
  return JSON.parse(bodies[0] ?? "null");
}

function makeClient(): CanvasAdminClient {
  return new CanvasAdminClient(BASE, "admin-token");
}

describe("CanvasAdminClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("finds users and courses by their sis ids", async () => {
    mockFetch({ id: 5 });
    expect(await makeClient().findUserBySisId("1001")).toBe(5);
    expect(capturedRequest().url).toBe(`${BASE}/api/v1/users/sis_user_id:1001`);

    mockFetch({ id: 12 });
    expect(await makeClient().findCourseBySisId("cs101")).toBe(12);
    expect(capturedRequest().url).toBe(`${BASE}/api/v1/courses/sis_course_id:cs101`);
    expect(capturedRequest().headers.get("authorization")).toBe("Bearer admin-token");
  });

  it("resolves absent users and courses to null", async () => {
    mockFetch({ message: "not found" }, 404);
    expect(await makeClient().findUserBySisId("1001")).toBeNull();
    expect(await makeClient().findCourseBySisId("cs101")).toBeNull();
  });

  it("creates a user with a login pseudonym", async () => {
    mockFetch({ id: 7 });
    const id = await makeClient().createUser(1, {
      name: "Teacher",
      email: "t@sjtu.edu.cn",
      sisId: "1001",
      loginId: "t1001",
      password: "pw",
    });
    expect(id).toBe(7);
    const request = capturedRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BASE}/api/v1/accounts/1/users`);
    expect(capturedBody()).toEqual({
      user: { name: "Teacher", skip_registration: true },
      pseudonym: { unique_id: "t1001", sis_user_id: "1001", password: "pw" },
      communication_channel: {
        type: "email",
        address: "t@sjtu.edu.cn",
        skip_confirmation: true,
      },
    });
  });

  it("creates a user without a password when none is given", async () => {
    mockFetch({ id: 7 });
    await makeClient().createUser(1, {
      name: "Teacher",
      email: "t@sjtu.edu.cn",
      sisId: "1001",
      loginId: "t1001",
    });
    const body = capturedBody() as Record<string, unknown>;
    expect(body.pseudonym).toEqual({ unique_id: "t1001", sis_user_id: "1001" });
  });

  it("creates a course under the account with its term", async () => {
    mockFetch({ id: 12 });
    const id = await makeClient().createCourse(1, {
      name: "Data Structures",
      code: "cs101",
      termId: 42,
    });
    expect(id).toBe(12);
    const request = capturedRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BASE}/api/v1/accounts/1/courses`);
    expect(capturedBody()).toEqual({
      course: {
        name: "Data Structures",
        course_code: "cs101",
        sis_course_id: "cs101",
        enrollment_term_id: 42,
      },
    });
  });

  it("publishes a course through the batch offer event", async () => {
    mockFetch({});
    await makeClient().publishCourse(1, 12);
    const request = capturedRequest();
    expect(request.method).toBe("PUT");
    expect(request.url).toBe(`${BASE}/api/v1/accounts/1/courses`);
    expect(capturedBody()).toEqual({ event: "offer", course_ids: [12] });
  });

  it("lists terms with their sis ids, including deleted ones", async () => {
    mockFetch({
      enrollment_terms: [
        { id: 42, name: "2026 Autumn", sis_term_id: "2026-autumn" },
        { id: 43, name: "Deleted Term", sis_term_id: null, workflow_state: "deleted" },
      ],
    });
    const terms = await makeClient().listTerms(1);
    expect(terms).toEqual([
      { id: 42, name: "2026 Autumn", sisTermId: "2026-autumn" },
      { id: 43, name: "Deleted Term", sisTermId: null },
    ]);
    const request = capturedRequest();
    expect(request.url).toBe(`${BASE}/api/v1/accounts/1/terms?workflow_state[]=all&per_page=100`);
  });

  it("creates a term with its sis id and dates", async () => {
    mockFetch({ id: 42, name: "2026 Autumn" });
    const id = await makeClient().createTerm(1, {
      name: "2026 Autumn",
      sisTermId: "2026-autumn",
      startAt: "2026-09-01T00:00:00Z",
      endAt: "2026-12-31T00:00:00Z",
    });
    expect(id).toBe(42);
    const request = capturedRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BASE}/api/v1/accounts/1/terms`);
    expect(capturedBody()).toEqual({
      enrollment_term: {
        name: "2026 Autumn",
        sis_term_id: "2026-autumn",
        start_at: "2026-09-01T00:00:00Z",
        end_at: "2026-12-31T00:00:00Z",
      },
    });
  });

  it("creates a name-only term when no sis id is given", async () => {
    mockFetch({ id: 44 });
    await makeClient().createTerm(1, { name: "Default-ish" });
    expect(capturedBody()).toEqual({ enrollment_term: { name: "Default-ish" } });
  });

  it("enrolls a user in a course as active", async () => {
    mockFetch({ id: 99 });
    await makeClient().enroll(12, { userId: 7, type: "TeacherEnrollment" });
    const request = capturedRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BASE}/api/v1/courses/12/enrollments`);
    expect(capturedBody()).toEqual({
      enrollment: { user_id: 7, type: "TeacherEnrollment", enrollment_state: "active" },
    });
  });

  it("propagates failures other than 404 as CanvasApiErrors", async () => {
    mockFetch({ message: "unauthorized" }, 401);
    await expect(
      makeClient().createUser(1, {
        name: "T",
        email: "t@sjtu.edu.cn",
        sisId: "1",
        loginId: "t",
      }),
    ).rejects.toBeInstanceOf(CanvasApiError);
  });
});
