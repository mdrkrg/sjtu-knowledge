import { describe, expect, it } from "vitest";
import { courseLabels } from "./course-labels.ts";

const base = {
  courseId: 101,
  courseName: "Data Structures",
  courseCode: "CS101",
  termName: "2026 Spring",
  sisCourseId: "SIS-2026-101",
};

describe("courseLabels", () => {
  it.each([
    ["  ", "CS101", "CS101"],
    ["", "", "Canvas 课程 101"],
    ["  Data \n Structures  ", "CS101", "Data Structures"],
  ])("formats the class name for %j and code %j", (courseName, courseCode, expected) => {
    expect(courseLabels({ ...base, courseName, courseCode }).knowledgeBaseName).toBe(expected);
  });

  it("names the workspace with the teaching class and the SIS course id", () => {
    expect(courseLabels(base)).toEqual({
      tenantName: "Data Structures SIS-2026-101",
      knowledgeBaseName: "Data Structures",
      description:
        "SIS 课程 ID SIS-2026-101 · Canvas 课程 #101 · 课程代码 CS101 · 学期 2026 Spring",
    });
  });

  it("falls back to the Canvas id when no SIS course id is recorded", () => {
    expect(courseLabels({ ...base, sisCourseId: null })).toEqual({
      tenantName: "Data Structures（Canvas #101）",
      knowledgeBaseName: "Data Structures",
      description: "Canvas 课程 #101 · 课程代码 CS101 · 学期 2026 Spring",
    });
  });

  it("treats a blank SIS course id as missing", () => {
    expect(courseLabels({ ...base, sisCourseId: "  " }).tenantName).toBe(
      "Data Structures（Canvas #101）",
    );
  });

  it("omits missing course code and term from the description", () => {
    expect(courseLabels({ ...base, courseCode: "", termName: null })).toMatchObject({
      description: "SIS 课程 ID SIS-2026-101 · Canvas 课程 #101",
    });
  });

  it("fits workspace and KB names in 80 and 120 UTF-16 units without splitting a character", () => {
    const labels = courseLabels({ ...base, courseName: "𝒜".repeat(100), sisCourseId: "SIS" });

    // After reserving the suffix, the available 75 and 119 units each end mid-character.
    expect(labels.tenantName).toBe(`${"𝒜".repeat(37)}… SIS`);
    expect(labels.knowledgeBaseName).toBe(`${"𝒜".repeat(59)}…`);
  });

  it("falls back to the Canvas id when the SIS course id cannot fit", () => {
    const identity = courseLabels({ ...base, sisCourseId: "S".repeat(79) });

    // Show the numeric suffix rather than a partial SIS ID.
    expect(identity.tenantName).toBe("Data Structures（Canvas #101）");
    expect(identity.description).toContain(`SIS 课程 ID ${"S".repeat(79)}`);
  });

  it("keeps the description within the 500-character limit", () => {
    const identity = courseLabels({ ...base, termName: "学".repeat(1000) });

    expect(identity.description.length).toBe(500);
    expect(identity.description).toContain("SIS 课程 ID SIS-2026-101 · Canvas 课程 #101");
  });
});
