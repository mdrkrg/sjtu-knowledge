import { describe, expect, it } from "vitest";
import { type BootstrapSpec, loadBootstrapSpec, runBootstrap } from "./bootstrap.ts";
import { CanvasAdminClient } from "./canvas/admin.ts";

const SPEC: BootstrapSpec = {
  accountId: 1,
  terms: [{ key: "2026-autumn", name: "2026 Autumn", sisTermId: "2026-autumn" }],
  users: [
    {
      kind: "teacher",
      email: "teacher@sjtu.edu.cn",
      sisId: "T1001",
      name: "Teacher",
      loginId: "t1001",
      password: "pw",
    },
    { kind: "student", email: "s1@sjtu.edu.cn", sisId: "S2001", name: "S One", loginId: "s2001" },
  ],
  courses: [
    {
      name: "Data Structures",
      code: "cs101",
      term: "2026-autumn",
      teachers: ["teacher@sjtu.edu.cn"],
      students: ["s1@sjtu.edu.cn"],
    },
  ],
};

describe("loadBootstrapSpec", () => {
  it("loads a valid spec file", async () => {
    const spec = await loadBootstrapSpec("src/fixtures/spec.example.json");
    expect(spec.accountId).toBe(1);
    expect(spec.users).toHaveLength(2);
  });

  it("rejects specs missing required fields", async () => {
    await expect(loadBootstrapSpec("src/fixtures/spec.invalid.json")).rejects.toThrow(
      "accountId, users, and courses",
    );
  });

  it("rejects a missing file", async () => {
    await expect(loadBootstrapSpec("no-such-file.json")).rejects.toThrow(
      "cannot read bootstrap spec",
    );
  });
});

describe("runBootstrap", () => {
  /** Records admin calls and simulates an initially empty canvas. */
  class RecordingAdmin extends CanvasAdminClient {
    users = new Map<string, number>();
    courses = new Map<string, number>();
    terms = new Map<string, { id: number; name: string; sisTermId: string | null }>();
    createdUsers: string[] = [];
    createdCourses: string[] = [];
    createdTerms: string[] = [];
    courseTermIds = new Map<string, number | undefined>();
    enrollments: { courseCode: string; sisId: string; type: string }[] = [];
    published: string[] = [];

    constructor() {
      super("https://canvas.test", "admin-token");
    }

    override async findUserBySisId(sisId: string): Promise<number | null> {
      return this.users.get(sisId) ?? null;
    }

    override async findCourseBySisId(sisCode: string): Promise<number | null> {
      return this.courses.get(sisCode) ?? null;
    }

    override async listTerms(
      accountId: number,
    ): Promise<{ id: number; name: string; sisTermId: string | null }[]> {
      void accountId;
      return [...this.terms.values()].map(({ id, name, sisTermId }) => ({ id, name, sisTermId }));
    }

    override async createTerm(
      accountId: number,
      input: { name: string; sisTermId?: string; startAt?: string; endAt?: string },
    ): Promise<number> {
      void accountId;
      const id = this.terms.size + 1;
      this.terms.set(input.name, { id, name: input.name, sisTermId: input.sisTermId ?? null });
      this.createdTerms.push(input.name);
      return id;
    }

    override async createUser(
      accountId: number,
      input: { name: string; email: string; sisId: string; loginId: string; password?: string },
    ): Promise<number> {
      void accountId;
      const id = this.users.size + 1;
      this.users.set(input.sisId, id);
      this.createdUsers.push(input.email);
      return id;
    }

    override async createCourse(
      accountId: number,
      input: { name: string; code: string; termId?: number },
    ): Promise<number> {
      void accountId;
      const id = this.courses.size + 1;
      this.courses.set(input.code, id);
      this.createdCourses.push(input.code);
      this.courseTermIds.set(input.code, input.termId);
      return id;
    }

    override async enroll(
      courseId: number,
      input: { userId: number; type: string },
    ): Promise<void> {
      void courseId;
      const courseCode = [...this.courses.entries()].find(([, id]) => id === courseId)?.[0] ?? "?";
      const sisId = [...this.users.entries()].find(([, id]) => id === input.userId)?.[0] ?? "?";
      this.enrollments.push({ courseCode, sisId, type: input.type });
    }

    override async publishCourse(accountId: number, courseId: number): Promise<void> {
      void accountId;
      const courseCode = [...this.courses.entries()].find(([, id]) => id === courseId)?.[0] ?? "?";
      this.published.push(courseCode);
    }
  }

  it("creates users and courses and enrolls everyone", async () => {
    const admin = new RecordingAdmin();
    const summary = await runBootstrap(admin, {
      ...SPEC,
      users: [...SPEC.users],
      courses: [...SPEC.courses],
    });

    expect(summary.terms[0]).toMatchObject({ key: "2026-autumn", created: true });
    expect(admin.createdTerms).toEqual(["2026 Autumn"]);
    expect(admin.courseTermIds.get("cs101")).toBe(summary.terms[0].canvasTermId);
    expect(summary.users.map((user) => user.created)).toEqual([true, true]);
    expect(summary.courses[0]).toMatchObject({ code: "cs101", created: true });
    expect(admin.enrollments).toEqual([
      { courseCode: "cs101", sisId: "T1001", type: "TeacherEnrollment" },
      { courseCode: "cs101", sisId: "S2001", type: "StudentEnrollment" },
    ]);
    expect(admin.published).toEqual(["cs101"]);
  });

  it("reuses existing terms, users, and courses on re-runs", async () => {
    const admin = new RecordingAdmin();
    await runBootstrap(admin, { ...SPEC, users: [...SPEC.users], courses: [...SPEC.courses] });
    const summary = await runBootstrap(admin, {
      ...SPEC,
      users: [...SPEC.users],
      courses: [...SPEC.courses],
    });

    expect(summary.terms[0].created).toBe(false);
    expect(summary.users.every((user) => !user.created)).toBe(true);
    expect(summary.courses[0].created).toBe(false);
    expect(admin.createdUsers).toHaveLength(2);
    expect(admin.createdCourses).toHaveLength(1);
    expect(admin.createdTerms).toHaveLength(1);
    expect(admin.published).toEqual(["cs101", "cs101"]);
  });

  it("reuses a term that already exists under its sis id", async () => {
    const admin = new RecordingAdmin();
    admin.terms.set("2026 Autumn", { id: 42, name: "2026 Autumn", sisTermId: "2026-autumn" });

    const summary = await runBootstrap(admin, {
      ...SPEC,
      users: [...SPEC.users],
      courses: [...SPEC.courses],
    });

    expect(summary.terms[0]).toEqual({ key: "2026-autumn", canvasTermId: 42, created: false });
    expect(admin.createdTerms).toHaveLength(0);
    expect(admin.courseTermIds.get("cs101")).toBe(42);
  });

  it("fails when a course references an unknown term key", async () => {
    const admin = new RecordingAdmin();
    await expect(
      runBootstrap(admin, {
        accountId: 1,
        terms: [...(SPEC.terms ?? [])],
        users: [...SPEC.users],
        courses: [{ name: "X", code: "x1", term: "ghost", teachers: [], students: [] }],
      }),
    ).rejects.toThrow("unknown term ghost");
  });

  it("fails when a course references an unknown user", async () => {
    const admin = new RecordingAdmin();
    await expect(
      runBootstrap(admin, {
        accountId: 1,
        users: [...SPEC.users],
        courses: [{ name: "X", code: "x1", teachers: ["ghost@sjtu.edu.cn"], students: [] }],
      }),
    ).rejects.toThrow("unknown user ghost@sjtu.edu.cn");
  });
});
