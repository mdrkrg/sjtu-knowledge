import { describe, expect, it } from "vitest";
import { CITATION_SYSTEM_PROMPT, TITLE_SYSTEM_PROMPT } from "./prompts";

describe("chat prompts", () => {
  it("defines the citation protocol and trust boundary", () => {
    expect(CITATION_SYSTEM_PROMPT).toContain('`<cite ids="1,2"/>`');
    expect(CITATION_SYSTEM_PROMPT).toContain("unique positive unit IDs in first-use order");
    expect(CITATION_SYSTEM_PROMPT).toContain("Citation output is valid only in this exact form");
    expect(CITATION_SYSTEM_PROMPT).toContain("Never expose unit IDs in visible prose");
    expect(CITATION_SYSTEM_PROMPT).toContain(
      "Before returning the answer, replace any other citation notation",
    );
    expect(CITATION_SYSTEM_PROMPT).toContain(
      "If citable retrieval evidence is insufficient, answer without a citation",
    );
    expect(CITATION_SYSTEM_PROMPT).not.toMatch(/[\r\n]$/);
  });

  it("defines the title language, length, and plain-text constraints", () => {
    expect(TITLE_SYSTEM_PROMPT).toContain("Use the primary language of the user input");
    expect(TITLE_SYSTEM_PROMPT).toContain("Return only one plain-text line");
    expect(TITLE_SYSTEM_PROMPT).toContain("Use at most 20 Unicode characters");
    expect(TITLE_SYSTEM_PROMPT).toContain(
      "Do not add quotation marks, labels, explanations, Markdown, or ending punctuation",
    );
    expect(TITLE_SYSTEM_PROMPT).not.toMatch(/[\r\n]$/);
  });
});
