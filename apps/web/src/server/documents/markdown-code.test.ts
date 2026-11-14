import { describe, expect, it } from "vitest";
import { safeMarkdownHtml } from "@/features/workspace/components/safeMarkdown";
import { markdownCodeRanges } from "./markdown-code";

describe("Markdown parser compatibility boundary", () => {
  const listCode = "`[ ] [x] **literal** ![literal](example.png)`";
  it.each([
    ["EOF space", `- ${listCode} `],
    ["quoted list with an EOF tab", `> - ${listCode}\t`],
    ["CRLF list with a trailing-space final item", `😀\r\n\r\n- ${listCode}\r\n- tail `],
    ["unchecked task with a repeated marker", `- [ ] [ ] Write ${listCode}.`],
    ["nested checked tasks with an EOF space", `- [x] - [x] ${listCode} `],
  ])("keeps exact list code offsets for %s", (_, source) => {
    const start = source.indexOf(listCode);
    expect(markdownCodeRanges(source).inline).toEqual([{ start, end: start + listCode.length }]);
  });

  // Fixed source slices are the contract, not either parser's token/value shape.
  // Render through the real frontend adapter to catch grammar drift on upgrades.
  it.each([
    {
      name: "original UTF-16/CRLF offsets and nested fence lines",
      source: "😀 `[x]`.\r\n\r\n> ```md\r\n> ![literal](x)\r\n> ````\r\n",
      inline: ["`[x]`"],
      blocks: ["```md\r\n> ![literal](x)\r\n> ````"],
      delimiterLines: ["> ```md", "> ````"],
      renderedCode: ["[x]", "![literal](x)\n"],
    },
    {
      name: "indented code containing literal fences",
      source: "    ```md\n    ![literal](x)\n    ```\n",
      inline: [],
      blocks: ["    ```md\n    ![literal](x)\n    ```"],
      delimiterLines: [],
      renderedCode: ["```md\n![literal](x)\n```\n"],
    },
    {
      name: "GFM cell boundaries and escaped separators",
      source: "| `a\\|b` | `x|![real](example.png)` |\n| --- | --- | --- |",
      inline: ["`a\\|b`"],
      blocks: [],
      delimiterLines: [],
      renderedCode: ["a|b"],
    },
    {
      name: "reference definitions rather than unsupported footnotes",
      source: "[^r]: `hidden`\n\nKeep `visible` and [^r].",
      inline: ["`visible`"],
      blocks: [],
      delimiterLines: [],
      renderedCode: ["visible"],
    },
    {
      name: "escaped link labels without code from image alt text",
      source: "[Use `a\\[ ![literal](x)`](https://example.test) ![`alt`](example.png)",
      inline: ["`a\\[ ![literal](x)`"],
      blocks: [],
      delimiterLines: [],
      renderedCode: ["a[ ![literal](x)"],
    },
    {
      name: "ordinary code alongside the renderer's math and Mermaid extensions",
      source: "$E=mc^2$ and `![literal](x)`.\n\n```mermaid\nflowchart LR\nA --> B\n```",
      inline: ["`![literal](x)`"],
      blocks: ["```mermaid\nflowchart LR\nA --> B\n```"],
      delimiterLines: ["```mermaid", "```"],
      renderedCode: ["$E=mc^2$", "![literal](x)", "```mermaid\nflowchart LR\nA --> B\n```"],
    },
  ])("preserves $name", ({ source, inline, blocks, delimiterLines, renderedCode }) => {
    const ranges = markdownCodeRanges(source);
    expect(ranges.inline.map(({ start, end }) => source.slice(start, end))).toEqual(inline);
    expect(ranges.fences.map(({ start, end }) => source.slice(start, end))).toEqual(blocks);
    expect(ranges.code).toEqual(
      [...ranges.fences, ...ranges.inline].sort((a, b) => a.start - b.start),
    );
    expect(
      [...ranges.fenceLines].map((start) => source.slice(start).split(/\r\n|\r|\n/, 1)[0]),
    ).toEqual(delimiterLines);

    const root = document.createElement("div");
    root.innerHTML = safeMarkdownHtml(source);
    expect([...root.querySelectorAll("code")].map((node) => node.textContent)).toEqual(
      renderedCode,
    );
  });
});
