import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getCanvasTeacherProfile,
  isCanvasCredentialRejected,
  listCanvasTeacherCourses,
} from "./client.ts";

const BASE = "https://canvas.test";

function mockFetch(body: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

interface MockResponse {
  body: unknown;
  status?: number;
  link?: string;
}

function mockFetchSequence(responses: MockResponse[]) {
  const fetchMock = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      const next = responses.shift();
      if (!next) throw new Error("unexpected fetch");
      const headers = new Headers();
      if (next.link) headers.set("link", next.link);
      return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers });
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const TEACHER_ENROLLMENT = [{ type: "teacher", enrollment_state: "active" }];

function course(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `Course ${id}`,
    course_code: `C${id}`,
    workflow_state: "available",
    ...overrides,
  };
}

describe("getCanvasTeacherProfile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("maps the caller's sis user id when Canvas supplies it", async () => {
    vi.stubEnv("CANVAS_BASE_URL", BASE);
    mockFetch({
      id: 7,
      primary_email: "teacher@sjtu.edu.cn",
      name: "Teacher",
      sis_user_id: "1001",
    });

    const profile = await getCanvasTeacherProfile("token");

    expect(profile).toEqual({
      id: 7,
      primaryEmail: "teacher@sjtu.edu.cn",
      displayName: "Teacher",
      sisUserId: "1001",
    });
  });

  // Both shapes must read as "no id": Canvas omits the key when SIS data is
  // unreadable for the caller and sends null for a caller without a SIS
  // pseudonym, and rejecting either one blocks OAuth login.
  it.each([
    { label: "omits the field", sisUserId: undefined },
    { label: "sends null", sisUserId: null },
  ])("returns a null sis user id when Canvas $label", async ({ sisUserId }) => {
    vi.stubEnv("CANVAS_BASE_URL", BASE);
    mockFetch({ id: 7, primary_email: "teacher@sjtu.edu.cn", sis_user_id: sisUserId });

    const profile = await getCanvasTeacherProfile("token");

    expect(profile.sisUserId).toBeNull();
  });
});

describe("listCanvasTeacherCourses", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    ["Insufficient scopes on access token.", true],
    ["Rate Limit Exceeded", false],
  ])("classifies a Canvas 403 with message %s (credential rejection: %s)", async (message, rejected) => {
    vi.stubEnv("CANVAS_BASE_URL", BASE);
    mockFetch({ errors: [{ message }] }, 403);

    const error = await listCanvasTeacherCourses("token").catch((error: unknown) => error);
    expect(error).toMatchObject({ status: 403 });
    expect(isCanvasCredentialRejected(error)).toBe(rejected);
  });

  it("requests the caller's active courses without total_scores", async () => {
    vi.stubEnv("CANVAS_BASE_URL", BASE);
    const fetchMock = mockFetchSequence([
      {
        body: [
          course(1, { enrollments: TEACHER_ENROLLMENT }),
          course(2, { enrollments: [{ type: "teacher", enrollment_state: "inactive" }] }),
          course(3, { enrollments: [{ type: "student", enrollment_state: "active" }] }),
          course(4, {
            workflow_state: "completed",
            enrollments: TEACHER_ENROLLMENT,
          }),
        ],
      },
    ]);

    const courses = await listCanvasTeacherCourses("token");

    expect(courses).toEqual([
      {
        id: 1,
        name: "Course 1",
        code: "C1",
        sisCourseId: null,
        workflowState: "available",
        termId: null,
        termName: null,
      },
    ]);
    const [requested, init] = fetchMock.mock.calls[0] ?? [];
    const requestedUrl = new URL(String(requested));
    expect(requestedUrl.searchParams.get("enrollment_state")).toBe("active");
    expect(requestedUrl.searchParams.getAll("include[]")).toEqual(["term"]);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("maps the Canvas SIS course id when the caller can read SIS data", async () => {
    vi.stubEnv("CANVAS_BASE_URL", BASE);
    mockFetchSequence([
      {
        body: [
          course(1, { sis_course_id: "SIS-2026-101", enrollments: TEACHER_ENROLLMENT }),
          course(2, { sis_course_id: null, enrollments: TEACHER_ENROLLMENT }),
          course(3, { sis_course_id: "", enrollments: TEACHER_ENROLLMENT }),
        ],
      },
    ]);

    const courses = await listCanvasTeacherCourses("token");

    expect(courses.map((entry) => entry.sisCourseId)).toEqual(["SIS-2026-101", null, null]);
  });

  it("follows Link pagination and maps term metadata", async () => {
    vi.stubEnv("CANVAS_BASE_URL", BASE);
    const fetchMock = mockFetchSequence([
      {
        body: [
          course(1, {
            enrollments: TEACHER_ENROLLMENT,
            term: { id: 9, name: "2026 Spring" },
          }),
        ],
        link: `<${BASE}/api/v1/courses?enrollment_state=active&page=2>; rel="next"`,
      },
      { body: [course(2, { enrollments: TEACHER_ENROLLMENT })] },
    ]);

    const courses = await listCanvasTeacherCourses("token");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      `${BASE}/api/v1/courses?enrollment_state=active&page=2`,
    );
    expect(courses).toEqual([
      {
        id: 1,
        name: "Course 1",
        code: "C1",
        sisCourseId: null,
        workflowState: "available",
        termId: "9",
        termName: "2026 Spring",
      },
      {
        id: 2,
        name: "Course 2",
        code: "C2",
        sisCourseId: null,
        workflowState: "available",
        termId: null,
        termName: null,
      },
    ]);
  });

  it("stops after the page cap instead of paging forever", async () => {
    vi.stubEnv("CANVAS_BASE_URL", BASE);
    const responses = Array.from({ length: 21 }, (_, index) => ({
      body: [course(index + 1, { enrollments: TEACHER_ENROLLMENT })],
      link: `<${BASE}/api/v1/courses?page=${index + 2}>; rel="next"`,
    }));
    const fetchMock = mockFetchSequence(responses);

    const courses = await listCanvasTeacherCourses("token");

    expect(fetchMock).toHaveBeenCalledTimes(20);
    expect(courses).toHaveLength(20);
  });
});
