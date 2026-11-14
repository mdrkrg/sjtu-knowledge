import { describe, expect, it } from "vitest";
import { withoutRetrievalImages } from "./retrieval-images";

describe("retrieval image removal", () => {
  it("removes parsed inline and reference images and their exclusive definitions", () => {
    const source =
      'Before ![x](<local://folder/a (1).png> "title") after.\n\n![ref][image]\n\n[image]: <local://folder/b.png> "title"';
    expect(withoutRetrievalImages(source)).toBe("Before  after.\n\n\n\n");
  });

  it("preserves shared reference definitions and ordinary links", () => {
    const source = "![image][ref] [link][ref]\n\n[ref]: local://shared/path";
    expect(withoutRetrievalImages(source)).toBe(" [link][ref]\n\n[ref]: local://shared/path");
  });

  it("removes duplicate image-only definitions as well as the first", () => {
    const source = "![photo][r]\n\n[r]: local://first\n[r]: local://second";
    expect(withoutRetrievalImages(source)).toBe("\n\n\n");
  });

  it("removes standalone HTML image tags but not comment, script, pre or code literals", () => {
    const source = [
      '<img src="local://remove" title="a > b">',
      "",
      '<!-- <img src="local://comment"> -->',
      "",
      "<script>const s = '<img src=\"local://script\">';</script>",
      "",
      '<pre><img src="local://pre"></pre>',
      "",
      "`![code](local://inline)`",
      "```md",
      "![code](local://fenced)",
      "```",
    ].join("\n");
    const result = withoutRetrievalImages(source);
    expect(result).not.toContain("local://remove");
    for (const name of ["comment", "script", "pre", "inline", "fenced"])
      expect(result).toContain(`local://${name}`);
  });

  it("uses the renderer's disabled footnote grammar around code and images", () => {
    const source = "[^n]: `![literal](local://code)` and ![real](local://image)";
    const result = withoutRetrievalImages(source);
    expect(result).toContain("`![literal](local://code)`");
    expect(result).not.toContain("local://image");
  });
});
