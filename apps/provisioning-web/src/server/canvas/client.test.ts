import { afterEach, describe, expect, it, vi } from "vitest";
import { getCanvasTeacherProfile } from "./client.ts";

const BASE = "https://canvas.test";

function mockFetch(body: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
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

  it("returns a null sis user id when Canvas omits the field", async () => {
    vi.stubEnv("CANVAS_BASE_URL", BASE);
    mockFetch({ id: 7, primary_email: "teacher@sjtu.edu.cn" });

    const profile = await getCanvasTeacherProfile("token");

    expect(profile.sisUserId).toBeNull();
  });
});
