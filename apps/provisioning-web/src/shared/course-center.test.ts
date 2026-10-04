import { describe, expect, it } from "vitest";
import { courseActionErrorMessage, courseActionErrorMessageFromResponse } from "./course-center";

/** One distinguishing phrase per code the course APIs answer with. */
const NEXT_STEP: Array<[number, string, string]> = [
  [401, "AUTH_REQUIRED", "回到 Canvas 重新进入供给门户"],
  [409, "CANVAS_AUTH_REQUIRED", "重新连接 Canvas"],
  [403, "COURSE_NOT_AUTHORIZED", "从 Canvas 课程内重新进入"],
  [403, "FORBIDDEN", "没有执行这项操作的权限"],
  [422, "INVALID_COURSE_STATE", "当前状态不允许这项操作"],
  [404, "COURSE_NOT_FOUND", "门户中没有这门课程"],
  [400, "INVALID_INPUT", "信息不完整或已过期"],
  [400, "INVALID_COMMAND", "操作集合不一致"],
  [500, "INTERNAL_ERROR", "门户内部错误"],
];

const GENERIC_MESSAGE = "操作失败，请刷新后重试或联系管理员。";

describe("courseActionErrorMessage", () => {
  it("names the next step for every code, never the generic line", () => {
    for (const [status, code, nextStep] of NEXT_STEP) {
      const message = courseActionErrorMessage(status, code);
      expect(message, `${status} ${code}`).toContain(nextStep);
      expect(message, `${status} ${code}`).not.toBe(GENERIC_MESSAGE);
    }
  });

  it("falls back to the generic line for a code or status it does not know", () => {
    expect(courseActionErrorMessage(418, "SOMETHING_NEW")).toBe(GENERIC_MESSAGE);
    expect(courseActionErrorMessage(422, undefined)).toBe(GENERIC_MESSAGE);
  });
});

describe("courseActionErrorMessageFromResponse", () => {
  it("reads the API's error code out of the body", async () => {
    const response = Response.json({ error: "COURSE_NOT_FOUND" }, { status: 404 });
    await expect(courseActionErrorMessageFromResponse(response)).resolves.toBe(
      courseActionErrorMessage(404, "COURSE_NOT_FOUND"),
    );
  });

  it("maps a body that is not JSON by its status", async () => {
    // The admin whitelist answers 403 with plain text, so the code is absent.
    const response = new Response("Administrator access required", { status: 403 });
    await expect(courseActionErrorMessageFromResponse(response)).resolves.toBe(
      courseActionErrorMessage(403, undefined),
    );
  });
});
