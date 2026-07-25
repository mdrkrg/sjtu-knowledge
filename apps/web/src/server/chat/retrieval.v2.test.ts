import { describe, expect, it } from "vitest";
import { projectCitationUnits } from "./retrieval";

describe("citation unit projection", () => {
  it("covers mixed semantic structures without a sentence limit", () => {
    const content = [
      "# Heading without punctuation",
      "Natural sentence. 第二句。",
      "- list item",
      "| A | B |",
      "```ts",
      "const value = 1",
      "```",
      ...Array.from({ length: 61 }, (_, index) => `Sentence ${index + 1}.`),
    ].join("\n");

    const units = projectCitationUnits(content);

    expect(units.length).toBeGreaterThan(61);
    expect(units.some((unit) => unit.kind === "structure" && unit.text.includes("Heading"))).toBe(
      true,
    );
    expect(units.some((unit) => unit.kind === "sentence" && unit.text === "第二句。")).toBe(true);
    expect(units.at(-1)?.text).toBe("Sentence 61.");
  });

  it("creates safe evidence for an image-only result", () => {
    const [unit] = projectCitationUnits("![Architecture](local://private/report.png)");

    expect(unit).toMatchObject({
      kind: "image",
      raw: "![Architecture](local://private/report.png)",
    });
    expect(unit?.text).toContain("alt: Architecture");
    expect(unit?.text).toContain("filename: report.png");
    expect(unit?.text).toContain("image without description");
    expect(unit?.text).not.toContain("local://");
  });
});
