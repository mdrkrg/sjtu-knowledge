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
    expect(courseLabels({ ...base, courseName, courseCode })).toMatchObject({
      tenantName: expected,
      knowledgeBaseName: expected,
    });
  });

  it("names the workspace with only the teaching class and keeps SIS metadata", () => {
    expect(courseLabels(base)).toEqual({
      tenantName: "Data Structures",
      knowledgeBaseName: "Data Structures",
      description:
        "SIS 课程 ID SIS-2026-101 · Canvas 课程 #101 · 课程代码 CS101 · 学期 2026 Spring",
    });
  });

  it("keeps the class name when no SIS course id is recorded", () => {
    expect(courseLabels({ ...base, sisCourseId: null })).toEqual({
      tenantName: "Data Structures",
      knowledgeBaseName: "Data Structures",
      description: "Canvas 课程 #101 · 课程代码 CS101 · 学期 2026 Spring",
    });
  });

  it("treats a blank SIS course id as missing", () => {
    expect(courseLabels({ ...base, sisCourseId: "  " }).tenantName).toBe("Data Structures");
  });

  it("omits missing course code and term from the description", () => {
    expect(courseLabels({ ...base, courseCode: "", termName: null })).toMatchObject({
      description: "SIS 课程 ID SIS-2026-101 · Canvas 课程 #101",
    });
  });

  it("fits workspace and KB names in 80 and 120 UTF-16 units without splitting a character", () => {
    const labels = courseLabels({ ...base, courseName: "𝒜".repeat(100), sisCourseId: "SIS" });

    // Reserving the ellipsis leaves 79 and 119 units, each ending mid-character.
    expect(labels.tenantName).toBe(`${"𝒜".repeat(39)}…`);
    expect(labels.knowledgeBaseName).toBe(`${"𝒜".repeat(59)}…`);
  });

  it("keeps a long SIS course id only in the description", () => {
    const identity = courseLabels({ ...base, sisCourseId: "S".repeat(79) });

    expect(identity.tenantName).toBe("Data Structures");
    expect(identity.description).toContain(`SIS 课程 ID ${"S".repeat(79)}`);
  });

  it.each([80, 81])("handles a class name of %i UTF-16 units", (length) => {
    const identity = courseLabels({ ...base, courseName: "学".repeat(length) });

    expect(identity.tenantName).toBe(length === 80 ? "学".repeat(80) : `${"学".repeat(79)}…`);
    expect(identity.knowledgeBaseName).toBe("学".repeat(length));
  });

  it("keeps the description within the 500-character limit", () => {
    const identity = courseLabels({ ...base, termName: "学".repeat(1000) });

    expect(identity.description.length).toBe(500);
    expect(identity.description).toContain("SIS 课程 ID SIS-2026-101 · Canvas 课程 #101");
  });
});
