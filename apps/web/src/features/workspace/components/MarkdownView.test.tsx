import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type EvidenceLocationStatus, MarkdownView } from "./MarkdownView";

afterEach(cleanup);

const renderEvidence = (markdown: string, start: number, text: string) => {
  const statuses: EvidenceLocationStatus[] = [];
  const evidenceRef = vi.fn();
  const view = render(() => (
    <MarkdownView
      markdown={markdown}
      evidence={{ start, end: start + text.length, text }}
      evidenceKey="message:reference"
      evidenceRef={evidenceRef}
      onEvidenceStatus={(_, status) => statuses.push(status)}
    />
  ));
  return { ...view, evidenceRef, statuses };
};

describe("MarkdownView evidence positioning", () => {
  it("highlights exact table body rows without changing Markdown parsing", async () => {
    const markdown =
      "**迭代评估报告**\n\n评估日期：\n\n| 组号 |  | 项目名称 |  |\n| --- | --- | --- | --- |\n|  | 迭代名称 |  | 实际起止日期 |\n| 任务达成情况：（完成的任务和实现的需求等） |  |  |  |\n| 经验和教训： |  |  |  |";
    const text = "| 迭代名称 |  | 实际起止日期 |";
    const result = renderEvidence(markdown, markdown.indexOf(text), text);

    await waitFor(() => expect(result.statuses.at(-1)).toBe("highlighted"));

    const highlighted = result.container.querySelector(".workspace-evidence-highlight");
    expect(highlighted?.textContent).toContain("迭代名称");
    expect(highlighted?.textContent).toContain("实际起止日期");
    expect(result.container.querySelector("table")).not.toBeNull();
    expect(result.container.textContent).not.toMatch(/[\uE000\uE001]/u);
    expect(result.evidenceRef).toHaveBeenLastCalledWith("message:reference", highlighted);
  });

  it("highlights evidence spanning multiple rendered text nodes without leaking markers", async () => {
    const markdown = "Before **strong** and [linked](https://example.test) after.";
    const text = "Before **strong** and [linked](https://example.test) after.";
    const result = renderEvidence(markdown, 0, text);

    await waitFor(() => expect(result.statuses.at(-1)).toBe("highlighted"));

    const highlighted = result.container.querySelector("mark.workspace-evidence-highlight");
    expect(highlighted?.textContent).toBe("Before strong and linked after.");
    expect(result.container.textContent).not.toMatch(/[\uE000\uE001]/u);
  });

  it("renders a merged contiguous range as one highlight", async () => {
    const markdown = "First **evidence**. Second [evidence](https://example.test).";
    const result = renderEvidence(markdown, 0, markdown);

    await waitFor(() => expect(result.statuses.at(-1)).toBe("highlighted"));

    const highlights = result.container.querySelectorAll("mark.workspace-evidence-highlight");
    expect(highlights).toHaveLength(1);
    expect(highlights[0]?.textContent).toBe("First evidence. Second evidence.");
    expect(result.evidenceRef).toHaveBeenLastCalledWith("message:reference", highlights[0]);
  });

  it.each([
    {
      name: "table header",
      markdown: "| Header | Value |\n| --- | --- |\n| Cell | Other |",
      text: "| Header | Value |",
      expected: "Header",
    },
    {
      name: "table last row",
      markdown: "| Header | Value |\n| --- | --- |\n| First | Row |\n| Last | Row |",
      text: "| Last | Row |",
      expected: "Last",
    },
    {
      name: "list item",
      markdown: "- First item\n- Second **item**",
      text: "Second **item**",
      expected: "Second item",
    },
    {
      name: "blockquote",
      markdown: "> Quoted **evidence**.",
      text: "Quoted **evidence**.",
      expected: "Quoted evidence.",
    },
  ])("highlights $name evidence", async ({ markdown, text, expected }) => {
    const result = renderEvidence(markdown, markdown.indexOf(text), text);

    await waitFor(() => expect(result.statuses.at(-1)).toBe("highlighted"));

    const highlighted = result.container.querySelector(".workspace-evidence-highlight");
    expect(highlighted?.textContent).toContain(expected);
    expect(result.container.textContent).not.toMatch(/[\uE000\uE001]/u);
  });

  it.each([
    { name: "unordered list", markdown: "- First item", expected: "First item" },
    { name: "ordered list", markdown: "1. First item", expected: "First item" },
    { name: "heading", markdown: "# Heading evidence", expected: "Heading evidence" },
    { name: "blockquote marker", markdown: "> Quoted evidence", expected: "Quoted evidence" },
    {
      name: "comparison in list",
      markdown: "- commitIndex > lastApplied  ",
      expected: "commitIndex > lastApplied",
    },
    {
      name: "inline formatting in list",
      markdown: "- Send **initial empty AppendEntries RPCs**",
      expected: "Send initial empty AppendEntries RPCs",
    },
  ])("highlights a full $name source range without changing its GFM structure", async ({
    markdown,
    expected,
  }) => {
    const result = renderEvidence(markdown, 0, markdown);

    await waitFor(() => expect(result.statuses.at(-1)).toBe("highlighted"));

    const highlighted = result.container.querySelector(".workspace-evidence-highlight");
    expect(highlighted?.textContent).toContain(expected);
    expect(result.container.textContent).not.toMatch(/[\uE000\uE001]/u);
    if (markdown.startsWith("- ") || /^\d+[.)]\s/u.test(markdown)) {
      expect(result.container.querySelector("li")).not.toBeNull();
    }
    if (markdown.startsWith("# ")) expect(result.container.querySelector("h1")).not.toBeNull();
    if (markdown.startsWith("> ")) {
      expect(result.container.querySelector("blockquote")).not.toBeNull();
    }
  });

  it("preserves visible pipes in a non-table paragraph", async () => {
    const markdown = "| visible pipe text |";
    const result = renderEvidence(markdown, 0, markdown);

    await waitFor(() => expect(result.statuses.at(-1)).toBe("highlighted"));

    const highlighted = result.container.querySelector(".workspace-evidence-highlight");
    expect(highlighted?.textContent).toBe(markdown);
    expect(result.container.querySelector("table")).toBeNull();
  });

  it("reports source mismatch separately from rendering failures", async () => {
    const statuses: EvidenceLocationStatus[] = [];
    render(() => (
      <MarkdownView
        markdown="Current source."
        evidence={{ start: 0, end: 15, text: "Previous source." }}
        evidenceKey="message:reference"
        onEvidenceStatus={(_, status) => statuses.push(status)}
      />
    ));

    await waitFor(() => expect(statuses.at(-1)).toBe("source-mismatch"));
  });

  it("promotes formula evidence to the stable container before enhancement", async () => {
    const markdown = "Before $E=mc^2$ after.";
    const text = "E=mc^2";
    const result = renderEvidence(markdown, markdown.indexOf(text), text);

    await waitFor(() => expect(result.statuses.at(-1)).toBe("highlighted"));
    await waitFor(() =>
      expect(result.container.querySelector(".workspace-math .katex")).not.toBeNull(),
    );

    const formula = result.container.querySelector<HTMLElement>(".workspace-math");
    expect(formula?.classList.contains("workspace-evidence-highlight")).toBe(true);
    expect(formula?.isConnected).toBe(true);
    expect(formula?.querySelector("mark.workspace-evidence-highlight")).toBeNull();
    expect(result.evidenceRef).toHaveBeenLastCalledWith("message:reference", formula);
  });

  it("splits ordinary highlights around a formula without splitting its container", async () => {
    const markdown = "Before $E=mc^2$ after.";
    const result = renderEvidence(markdown, 0, markdown);

    await waitFor(() => expect(result.statuses.at(-1)).toBe("highlighted"));
    await waitFor(() =>
      expect(result.container.querySelector(".workspace-math .katex")).not.toBeNull(),
    );

    const formula = result.container.querySelector<HTMLElement>(".workspace-math");
    const marks = result.container.querySelectorAll("mark.workspace-evidence-highlight");
    expect(formula?.classList.contains("workspace-evidence-highlight")).toBe(true);
    expect(formula?.querySelector("mark")).toBeNull();
    expect(marks).toHaveLength(2);
    expect(marks[0]?.textContent).toContain("Before");
    expect(marks[1]?.textContent).toContain("after");
    expect(result.evidenceRef).toHaveBeenLastCalledWith("message:reference", marks[0]);
  });
});
