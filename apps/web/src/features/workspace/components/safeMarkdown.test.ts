import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSafeMarkdown, safeMarkdownHtml } from "./safeMarkdown";

declare global {
  interface PromiseConstructor {
    withResolvers<T>(): {
      promise: Promise<T>;
      resolve(value: T | PromiseLike<T>): void;
      reject(reason?: unknown): void;
    };
  }
}

const katexRender = vi.fn((expression: string, target: HTMLElement) => {
  const rendered = document.createElement("span");
  rendered.className = "katex";
  rendered.textContent = expression;
  target.append(rendered);
});
const mermaidInitialize = vi.fn();
const mermaidRender = vi.fn(async (_id: string, definition: string) => ({
  svg: `<svg viewBox="0 0 100 40"><style>.bad{fill:red}</style><foreignObject>bad</foreignObject><path d="M0 0L10 10" style="stroke:red" onclick="bad()"/><text x="5" y="20">${definition}</text><a href="https://evil.test"><rect width="10" height="10"/></a></svg>`,
  bindFunctions: vi.fn(),
}));

vi.mock("katex", () => ({ default: { render: katexRender } }));
vi.mock("mermaid", () => ({
  default: { initialize: mermaidInitialize, render: mermaidRender },
}));

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllEnvs();
  katexRender.mockClear();
  mermaidInitialize.mockClear();
  mermaidRender.mockClear();
});

describe("safe Markdown special syntax", () => {
  it.each([
    "Inline $E=mc^2$.",
    "$$E=mc^2$$",
    "$$\nE=mc^2\n$$",
    String.raw`Inline \(E=mc^2\).`,
    String.raw`\[E=mc^2\]`,
    String.raw`\[
E=mc^2
\]`,
    "```mermaid\nflowchart LR\nA --> B\n```",
  ])("creates a safe source-preserving placeholder for %s", (source) => {
    const root = document.createElement("div");
    root.innerHTML = safeMarkdownHtml(source);

    const placeholder = root.querySelector(".workspace-math, .workspace-mermaid");
    expect(placeholder).not.toBeNull();
    const expectedSource = source.startsWith("Inline ") ? source.slice(7, -1) : source;
    expect(placeholder?.querySelector(":scope > code.workspace-special-source")?.textContent).toBe(
      expectedSource,
    );
    expect(root.querySelector("svg, style, script")).toBeNull();
  });

  it.each([
    "$5",
    "Price is $5.00",
    String.raw`Literal \$x\$`,
    "\uE100$x$\uE101",
    "`$x$`",
    "```text\n$x$\n```",
    "$x",
    "```mermaid\nflowchart LR",
  ])("keeps non-special input as ordinary Markdown for %s", (source) => {
    const root = document.createElement("div");
    root.innerHTML = safeMarkdownHtml(source);
    expect(root.querySelector(".workspace-math, .workspace-mermaid")).toBeNull();
  });

  it("preserves existing HTML, URL, image, and forged-class restrictions", () => {
    const root = document.createElement("div");
    root.innerHTML = safeMarkdownHtml(
      '<svg onload="bad()"></svg><script>bad()</script><span class="workspace-mermaid">fake</span> [bad](javascript:bad()) ![bad](https://evil.test/a.png)',
    );

    expect(root.querySelector("svg, script, .workspace-mermaid, a, img")).toBeNull();
    expect(root.textContent).toContain("<svg");
  });

  it("rewrites trusted document images into the application base", () => {
    vi.stubEnv("BASE_URL", "/web/");
    const root = document.createElement("div");
    root.innerHTML = safeMarkdownHtml(
      "![figure](/api/documents/document/images?file_path=figure.png)",
    );

    expect(root.querySelector("img")?.getAttribute("src")).toBe(
      "/web/api/documents/document/images?file_path=figure.png",
    );
  });
});

describe("safe Markdown enhancement", () => {
  it("uses exact KaTeX safety options and strips trusted sentinels from expressions", async () => {
    const marker = "\uE000workspace-citation-0-0\uE001";
    const root = document.createElement("div");
    document.body.append(root);
    const session = renderSafeMarkdown(root, `Inline $E=mc^2${marker}$.`);

    await session.enhance();

    expect(katexRender).toHaveBeenCalledWith("E=mc^2", expect.any(HTMLElement), {
      displayMode: false,
      output: "htmlAndMathml",
      throwOnError: true,
      trust: false,
      strict: "error",
      maxExpand: 1000,
      maxSize: 20,
    });
    expect(root.querySelector(".workspace-math")?.textContent).toBe("E=mc^2");
  });

  it("enhances a single-line block formula", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const session = renderSafeMarkdown(root, "$$\\int_0^1 x^2 dx$$");

    await session.enhance();

    expect(katexRender).toHaveBeenCalledWith(
      "\\int_0^1 x^2 dx",
      expect.any(HTMLElement),
      expect.objectContaining({ displayMode: true }),
    );
    expect(root.querySelector(".workspace-special-error")).toBeNull();
  });

  it.each([
    { source: String.raw`Inline \(E=mc^2\).`, expression: "E=mc^2", displayMode: false },
    {
      source: String.raw`\[\int_0^1 x^2 dx\]`,
      expression: String.raw`\int_0^1 x^2 dx`,
      displayMode: true,
    },
  ])("enhances $source with TeX delimiters", async ({ source, expression, displayMode }) => {
    const root = document.createElement("div");
    document.body.append(root);
    const session = renderSafeMarkdown(root, source);

    await session.enhance();

    expect(katexRender).toHaveBeenCalledWith(
      expression,
      expect.any(HTMLElement),
      expect.objectContaining({ displayMode }),
    );
    expect(root.querySelector(".workspace-special-error")).toBeNull();
  });

  it.each([
    "$$E=mc^2$$\uE000workspace-citation-0-0\uE001",
    "```mermaid\nflowchart LR\nA --> B\n```\uE000workspace-citation-0-0\uE001",
  ])("keeps a trusted citation sentinel after a block delimiter in the placeholder", (source) => {
    const root = document.createElement("div");
    root.innerHTML = safeMarkdownHtml(source);
    expect(root.querySelector("code.workspace-special-source")?.textContent).toBe(source);
  });

  it("initializes Mermaid safely, sanitizes SVG, and never invokes bindFunctions", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const session = renderSafeMarkdown(root, "```mermaid\nflowchart LR\nA[开始] --> B[完成]\n```");

    await session.enhance();

    expect(mermaidInitialize).toHaveBeenCalledWith({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      htmlLabels: false,
      maxTextSize: 50_000,
      maxEdges: 500,
    });
    expect(mermaidRender).toHaveBeenCalledWith(
      expect.stringMatching(/^workspace-mermaid-\d+$/u),
      "flowchart LR\nA[开始] --> B[完成]",
    );
    expect(root.querySelector("svg path, svg rect, svg text")).not.toBeNull();
    expect(root.querySelector("style, foreignObject, [style], [onclick], a[href]")).toBeNull();
  });

  it("keeps source and adds one fixed error when a citation changes a placeholder", async () => {
    const marker = "\uE000workspace-citation-0-0\uE001";
    const root = document.createElement("div");
    document.body.append(root);
    const session = renderSafeMarkdown(root, `$x${marker}$.`);
    const source = root.querySelector(".workspace-special-source")?.firstChild;
    const button = document.createElement("button");
    button.textContent = "1";
    source?.parentNode?.insertBefore(button, source.nextSibling);

    await session.enhance();
    await session.enhance();

    expect(katexRender).not.toHaveBeenCalled();
    expect(root.querySelector("button")?.textContent).toBe("1");
    expect(root.querySelectorAll('.workspace-special-error[role="status"]')).toHaveLength(1);
    expect(root.textContent).toContain(`$x${marker}$`);
  });

  it("discards stale and cancelled async Mermaid results", async () => {
    const firstGate = Promise.withResolvers<Awaited<ReturnType<typeof mermaidRender>>>();
    mermaidRender.mockImplementationOnce(() => firstGate.promise);
    const root = document.createElement("div");
    document.body.append(root);
    const first = renderSafeMarkdown(root, "```mermaid\nflowchart LR\nA --> B\n```");
    const firstEnhancement = first.enhance();
    await Promise.resolve();
    const second = renderSafeMarkdown(root, "```mermaid\nflowchart LR\nC --> D\n```");
    await second.enhance();
    firstGate.resolve({
      svg: '<svg viewBox="0 0 10 10"><text>stale</text></svg>',
      bindFunctions: vi.fn(),
    });
    await firstEnhancement;

    expect(root.textContent).toContain("flowchart LR\nC --> D");
    expect(root.textContent).not.toContain("stale");
    const cancelledGate = Promise.withResolvers<Awaited<ReturnType<typeof mermaidRender>>>();
    mermaidRender.mockImplementationOnce(() => cancelledGate.promise);
    const cancelled = renderSafeMarkdown(root, "```mermaid\nflowchart LR\nE --> F\n```");
    const cancelledEnhancement = cancelled.enhance();
    cancelled.cancel();
    cancelledGate.resolve({
      svg: '<svg viewBox="0 0 10 10"><text>cancelled</text></svg>',
      bindFunctions: vi.fn(),
    });
    await cancelledEnhancement;
    expect(root.textContent).not.toContain("cancelled");
  });
});
