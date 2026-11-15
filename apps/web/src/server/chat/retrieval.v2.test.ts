import { createHash } from "node:crypto";
import type { Citation, KnowledgeRetrieveResult } from "@sjtu-knowledge/weknora-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDocumentArtifact, resetDocumentArtifactCacheForTests } from "../documents/catalog";
import { getDocumentImage } from "../documents/image-proxy";
import { markdownCodeRanges, overlapsCode } from "../documents/markdown-code";
import { serializeGenerationInput } from "./generator";
import { buildRetrievalContext, projectCitationUnits } from "./retrieval";

afterEach(resetDocumentArtifactCacheForTests);

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

const runeLength = (value: string) => [...value].length;

/** Rune `[start_at, end_at)` of `text` inside `markdown`. */
const rangeOf = (markdown: string, text: string) => {
  const start = runeLength(markdown.slice(0, markdown.indexOf(text)));
  return { start_at: start, end_at: start + runeLength(text) };
};

const citation = (
  markdown: string,
  text: string,
  chunkId: string,
  options: { chunkType?: string; knowledgeId?: string } = {},
): Citation => ({
  ...rangeOf(markdown, text),
  text,
  chunk_id: chunkId,
  knowledge_id: options.knowledgeId ?? "knowledge-1",
  content_revision: 0,
  chunk_type: options.chunkType ?? "child",
  locatable: true,
});

const uncitableCitation = (
  text: string,
  chunkId: string,
  knowledgeId = "knowledge-1",
): Citation => ({
  text,
  chunk_id: chunkId,
  knowledge_id: knowledgeId,
  start_at: 0,
  end_at: 0,
  content_revision: 0,
  chunk_type: "summary",
  locatable: false,
});

const retrieveResult = (
  overrides: Partial<KnowledgeRetrieveResult> & Pick<KnowledgeRetrieveResult, "id">,
): KnowledgeRetrieveResult => ({
  content: "",
  knowledge_id: "knowledge-1",
  chunk_index: 0,
  knowledge_title: "Document",
  start_at: 0,
  end_at: 0,
  score: 1,
  match_type: "vector",
  sub_chunk_id: [],
  metadata: {},
  chunk_type: "child",
  parent_chunk_id: "",
  image_info: "",
  knowledge_filename: "document.md",
  knowledge_source: "file",
  knowledge_channel: "api",
  chunk_metadata: {},
  matched_content: "",
  knowledge_description: "",
  knowledge_base_id: "kb-1",
  citations: [],
  ...overrides,
});

type ArtifactLoader = (id: string, type: string, params?: { attempt?: number }) => Promise<unknown>;

const artifactService = (markdown: string, options: { getArtifact?: ArtifactLoader } = {}) => ({
  workspaceId: 1,
  client: {
    knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
    knowledge: {
      get: async () => ({
        id: "knowledge-1",
        title: "Document",
        tenant_id: 1,
        knowledge_base_id: "kb-1",
      }),
      getArtifact:
        options.getArtifact ??
        ((_id: string, type: string, params?: { attempt?: number }) =>
          Promise.resolve({
            knowledge_id: "knowledge-1",
            content: type === "markdown" ? markdown : "{}",
            parse_attempt: params?.attempt ?? 1,
          })),
      getChunk: async (id: string) => ({ id, knowledge_id: "knowledge-1" }),
    },
  },
});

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

  it("preserves semantic operators while projecting Markdown syntax", () => {
    const content = [
      "> quoted evidence",
      "commitIndex > lastApplied.",
      "T >= currentTerm.",
      "A --> B",
      "Use **strong** [label](https://example.test).",
    ].join("\n");

    const units = projectCitationUnits(content);

    expect(units.map((unit) => unit.text)).toEqual([
      "quoted evidence",
      "commitIndex > lastApplied.",
      "T >= currentTerm.",
      "A --> B",
      "Use strong label.",
    ]);
    expect(
      units.map((unit) => content.slice(unit.relativeCodeUnitStart, unit.relativeCodeUnitEnd)),
    ).toEqual(units.map((unit) => unit.raw));
  });

  it("preserves code text and non-delimiter operators", () => {
    const units = projectCitationUnits("Use `_a_` and a ** b ** c.\n```txt\n*a*\n```");

    expect(units.map((unit) => unit.text)).toEqual(["Use _a_ and a ** b ** c.", "*a*"]);
  });

  it("skips complete image expressions without leaking destinations", () => {
    const units = projectCitationUnits(
      "Before. ![Architecture](local://private/report.png) After.",
    );

    expect(units.map((unit) => unit.text)).toEqual(["Before.", "After."]);
    expect(units.some((unit) => unit.text.includes("local://"))).toBe(false);
    expect(projectCitationUnits("![Architecture](local://private/report.png)")).toEqual([]);
  });

  it("keeps escaped image syntax citable through document projection", async () => {
    const markdown = "Before \\![literal](local://tenant/exports/p.png) after.";
    const result = retrieveResult({
      id: "escaped",
      content: markdown,
      parse_attempt: 1,
      artifact_available: true,
      citations: [citation(markdown, markdown, "chunk")],
    });
    const service = artifactService(markdown);
    const artifact = await getDocumentArtifact("knowledge-1", service as never, undefined, 1);
    expect(artifact.document.sections[0].markdown).toBe(markdown);
    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      service as never,
    );
    expect(context.units.length).toBeGreaterThan(0);
    expect(context.units.every((unit) => unit.spans.length > 0)).toBe(true);
    for (const unit of context.units) {
      const span = unit.spans[0];
      expect(
        artifact.document.sections[0].markdown.slice(span.rendered.start, span.rendered.end),
      ).toBe(span.rendered.text);
    }
  });

  it.each([
    ["reference", "![photo][R]", '\n\n[r]: <local://tenant/exports/a (1).png> "caption"'],
    ["angle destination", '![photo](<local://tenant/exports/a (1).png> "caption")', ""],
  ])("proxies %s images and maps surrounding citations", async (_, image, definition) => {
    const path = "local://tenant/exports/a (1).png";
    const markdown = `😀 Before. ${image} After.${definition}`;
    const manifest = JSON.stringify({
      [path]: { serving_url: path, mime_type: "image/png", size: 1 },
    });
    const service = artifactService(markdown, {
      getArtifact: async (_id, type, params) => ({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? markdown : manifest,
        parse_attempt: params?.attempt ?? 1,
      }),
    });
    const downloadFile = vi.fn(
      async () => new Response("image", { headers: { "Content-Type": "image/png" } }),
    );
    Object.assign(service.client.knowledgeBases, { downloadFile });
    const artifact = await getDocumentArtifact("knowledge-1", service as never, undefined, 1);
    const rendered = artifact.document.sections[0].markdown;
    expect(rendered).toContain("![photo](/api/documents/knowledge-1/images?");
    expect(rendered).toContain(' "caption")');
    expect(rendered).not.toContain(image);
    expect((await getDocumentImage("knowledge-1", path, service as never)).status).toBe(200);
    expect(downloadFile).toHaveBeenCalledWith("kb-1", path);
    const result = retrieveResult({
      id: "image",
      content: markdown,
      parse_attempt: 1,
      artifact_available: true,
      citations: [citation(markdown, `😀 Before. ${image} After.`, "chunk")],
    });
    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      service as never,
    );
    expect(context.units.map((unit) => unit.text)).toEqual(["😀 Before.", "After."]);
    expect(context.units.every((unit) => unit.spans.length === 1)).toBe(true);
    for (const unit of context.units) {
      const span = unit.spans[0];
      expect(rendered.slice(span.rendered.start, span.rendered.end)).toBe(span.rendered.text);
    }
  });

  it("rewrites references whose definitions are in a later section", async () => {
    const path = "local://tenant/exports/allowed.png";
    const markdown = `# First\n![allowed][shared] [ordinary link][shared]\n# Second\n\n[shared]: ${path}`;
    const manifest = JSON.stringify({
      [path]: { serving_url: path, mime_type: "image/png", size: 1 },
    });
    const service = artifactService(markdown, {
      getArtifact: async (_id, type, params) => ({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? markdown : manifest,
        parse_attempt: params?.attempt ?? 1,
      }),
    });
    const artifact = await getDocumentArtifact("knowledge-1", service as never);
    expect(artifact.document.sections[0].markdown).toContain("![allowed](/api/documents/");
    expect(artifact.document.sections[0].markdown).toContain("[ordinary link][shared]");
  });

  it("preserves image syntax inside inline and fenced code while skipping real images", () => {
    const content = [
      "中文😀 `![inline](example.png)` and ![real](local://private/p.png) after.",
      "````md",
      "```",
      "# literal heading",
      "![literal](example.png)",
      "```",
      "````",
      "After fence.",
    ].join("\n");
    const units = projectCitationUnits(content);
    expect(units.map((unit) => unit.text)).toEqual([
      "中文😀 ![inline](example.png) and",
      "after.",
      "```",
      "# literal heading",
      "![literal](example.png)",
      "```",
      "After fence.",
    ]);
    for (const unit of units)
      expect(content.slice(unit.relativeCodeUnitStart, unit.relativeCodeUnitEnd)).toBe(unit.raw);
    expect(units.some((unit) => unit.text.includes("local://private/p.png"))).toBe(false);
  });

  it("preserves image syntax in multiline inline code", () => {
    const content = "Before `first line\n![literal](example.png)` after.";
    const units = projectCitationUnits(content);
    expect(units.map((unit) => unit.text)).toEqual([
      "Before first line",
      "![literal](example.png) after.",
    ]);
    for (const unit of units)
      expect(content.slice(unit.relativeCodeUnitStart, unit.relativeCodeUnitEnd)).toBe(unit.raw);
  });

  it.each([
    ["list continuation", "- item\n\n    ![real](local://tenant/exports/p.png)"],
    ["block boundary", "Unmatched `code\n# Heading\n![real](local://tenant/exports/p.png)\n` end"],
    [
      "nested block boundary",
      "- text `open\n\n  # Heading\n  ![real](local://tenant/exports/p.png)\n  ` end",
    ],
    ["code in alt text", "Before ![`code`](local://tenant/exports/p.png) after."],
    ["table cells", "| ` | ![real](local://tenant/exports/p.png) ` |\n| --- | --- |"],
    [
      "duplicate definitions",
      `[r]: /one\n[r]: /${"x".repeat(80)}\n\n![real](local://tenant/exports/p.png)\n\`${"z".repeat(120)}\``,
    ],
  ])("rewrites and excludes real images in %s", async (_, markdown) => {
    const path = "local://tenant/exports/p.png";
    const result = {
      id: "result-1",
      knowledge_id: "knowledge-1",
      content: markdown,
      score: 1,
      match_type: "vector",
      sub_chunk_id: [],
      parse_attempt: 1,
      artifact_available: true,
      citations: [
        {
          text: markdown,
          chunk_id: "chunk-1",
          knowledge_id: "knowledge-1",
          start_at: 0,
          end_at: [...markdown].length,
          content_revision: 0,
          locatable: true,
          chunk_type: "text",
        },
      ],
    };
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: async (_: string, type: string) => ({
            knowledge_id: "knowledge-1",
            content:
              type === "markdown"
                ? markdown
                : JSON.stringify({
                    [path]: { serving_url: path, mime_type: "image/png", size: 100 },
                  }),
            parse_attempt: 1,
          }),
          getChunk: async () => ({ id: "chunk-1", knowledge_id: "knowledge-1" }),
        },
      },
    };
    const artifact = await getDocumentArtifact("knowledge-1", service as never);
    const rendered = artifact.document.sections.map((section) => section.markdown).join("");
    expect(rendered).toContain("/api/documents/knowledge-1/images?");
    expect(rendered).not.toContain(path);
    const context = await buildRetrievalContext(
      [result as never],
      new Set(["knowledge-1"]),
      service as never,
    );
    expect(serializeGenerationInput({ query: "q", history: [], retrieval: context })).not.toContain(
      path,
    );
  });

  it("preserves original UTF-16 offsets for code in CRLF documents", () => {
    const content = "😀\r\n```md\r\n![literal](example.png)\r\n```";
    const literal = projectCitationUnits(content).find(
      (unit) => unit.text === "![literal](example.png)",
    );
    expect(
      literal && content.slice(literal.relativeCodeUnitStart, literal.relativeCodeUnitEnd),
    ).toBe("![literal](example.png)");
  });

  it.each([
    ["multiline inline code", "- Before `first line\n  ![literal](example.png)` after."],
    ["fenced code ending in a space", "- item\n\n  ```md\n  ![literal](example.png)\n  ``` "],
    ["tab-indented fenced code", "- item\n\n  ```md\n  \t![literal](example.png)\n  ```"],
    ["escaped table separator", "| `a\\|b \\[ ![literal](example.png)` |\n| --- |"],
    ["escaped link label", "[Use `a\\[ ![literal](example.png)`](https://example.test)"],
  ])("preserves %s", (_, content) => {
    const unit = projectCitationUnits(content).find((item) => item.text.includes("![literal]"));
    expect(unit?.raw).toContain("![literal](example.png)");
    expect(unit && content.slice(unit.relativeCodeUnitStart, unit.relativeCodeUnitEnd)).toBe(
      unit?.raw,
    );
  });

  it("does not project code fence delimiters from CR-only documents", () => {
    const content = "😀\r```md\r![literal](example.png)\r```";
    expect(projectCitationUnits(content).map((unit) => unit.text)).toEqual([
      "😀",
      "![literal](example.png)",
    ]);
  });

  it("maps escaped table code to its own cell rather than a matching later image", () => {
    const image = "![real](local://tenant/exports/p.png)";
    const content = `| \`x\\|${image}\` | \`x|${image}\` |\n| --- | --- | --- |`;
    const first = content.indexOf(image);
    const second = content.indexOf(image, first + image.length);
    const code = markdownCodeRanges(content).code;
    expect(overlapsCode(code, first, first + 1)).toBe(true);
    expect(overlapsCode(code, second, second + 1)).toBe(false);
    const units = projectCitationUnits(content).filter((unit) => unit.text.includes(image));
    expect(units).toHaveLength(1);
    expect(units[0].relativeCodeUnitStart).toBeLessThanOrEqual(first);
    expect(units[0].relativeCodeUnitEnd).toBeLessThan(second);
  });

  it("maps code evidence through document rendering and includes it in generation input", async () => {
    const listCodeText = "[ ] [x] **literal** ![literal](example.png)";
    const image = "![real](local://private/p.png)";
    const markdown = [
      "# Source",
      "中文😀 `![inline](example.png)`",
      "````md",
      "```",
      "# literal heading",
      "![literal](example.png)",
      "```",
      "````",
      image,
      `- [x] Write \`${listCodeText}\`. `,
    ].join("\r\n");
    const result = {
      id: "result-code",
      knowledge_id: "knowledge-code",
      content: markdown,
      score: 1,
      match_type: "vector",
      sub_chunk_id: [],
      parse_attempt: 1,
      artifact_available: true,
      citations: [
        {
          text: markdown,
          chunk_id: "chunk-code",
          knowledge_id: "knowledge-code",
          start_at: 0,
          end_at: [...markdown].length,
          content_revision: 0,
          locatable: true,
          chunk_type: "text",
        },
      ],
    };
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-code",
            title: "Code",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: async (_: string, type: string) => ({
            knowledge_id: "knowledge-code",
            content: type === "markdown" ? markdown : "{}",
            parse_attempt: 1,
          }),
          getChunk: async () => ({ id: "chunk-code", knowledge_id: "knowledge-code" }),
        },
      },
    };
    const context = await buildRetrievalContext(
      [result as never],
      new Set(["knowledge-code"]),
      service as never,
    );
    expect(context.units.map((unit) => unit.text)).toContain("![literal](example.png)");
    expect(context.units.map((unit) => unit.text)).toContain("# literal heading");
    const literal = context.units.find((unit) => unit.text === "![literal](example.png)");
    expect(literal?.spans[0]?.source.text).toBe("![literal](example.png)");
    expect(literal?.spans[0]?.rendered.text).toBe("![literal](example.png)");
    expect(literal?.spans[0]?.sectionId).toBe("knowledge-code-0");
    const task = context.units.find((unit) => unit.text.includes(listCodeText));
    expect(task?.spans[0]?.source.text).toContain(listCodeText);
    expect(task?.spans[0]?.rendered.text).toContain(listCodeText);
    const artifact = await getDocumentArtifact("knowledge-code", service as never);
    expect(artifact.document.sections.map((section) => section.markdown).join("")).toBe(
      markdown.replace(image, ""),
    );
    const input = serializeGenerationInput({ query: "q", history: [], retrieval: context });
    expect(input).toContain("![literal](example.png)");
    expect(input).toContain(listCodeText);
    expect(input).not.toContain("local://private/p.png");
  });

  it("never joins semantic text across citation boundaries", () => {
    const first = projectCitationUnits("First half");
    const second = projectCitationUnits(" finishes here.");

    expect(first.map((unit) => unit.text)).toEqual(["First half"]);
    expect(second.map((unit) => unit.text)).toEqual(["finishes here."]);
  });
});

describe("citation evidence adoption", () => {
  it("locates each citation from its artifact range and isolates failures", async () => {
    const markdown = "Alpha. Beta. Gamma.";
    const result = retrieveResult({
      id: "result-1",
      content: "provider merge must not be cited",
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [
        citation(markdown, "Alpha.", "chunk-a"),
        citation(markdown, "Beta.", "chunk-b"),
        { ...citation(markdown, "Gamma.", "chunk-c"), start_at: 99, end_at: 105 },
      ],
    });

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown) as never,
    );

    expect(context.units.map((unit) => unit.text)).toEqual(["Alpha.", "Beta."]);
    expect(context.units.map((unit) => unit.spans[0]?.source)).toEqual([
      { start: 0, end: 6, text: "Alpha." },
      { start: 7, end: 12, text: "Beta." },
    ]);
    expect(context.units.map((unit) => unit.spans[0]?.parseAttempt)).toEqual([3, 3]);
    expect(context.units.map((unit) => unit.spans[0]?.chunkId)).toEqual(["chunk-a", "chunk-b"]);
    expect(context.results[0]?.unitIds).toEqual([1, 2]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-1", rank: 1, score: 1, text: "Gamma." },
      { resultId: "result-1", rank: 1, score: 1, text: "provider merge must not be cited" },
    ]);
  });

  it("keeps unlocatable citations as uncitable context without loading an artifact", async () => {
    const text = "Generated evidence without a trustworthy source range.";
    const result = retrieveResult({
      id: "result-generated",
      content: text,
      score: 0.8,
      match_type: "unknown",
      parse_attempt: 3,
      artifact_sha256: sha256("unrelated artifact"),
      artifact_available: true,
      citations: [uncitableCitation(text, "chunk-generated")],
    });
    const getArtifact = vi.fn(() => Promise.reject(new Error("artifact must not load")));

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService("", { getArtifact }) as never,
    );

    expect(getArtifact).not.toHaveBeenCalled();
    expect(context.units).toEqual([]);
    expect(context.results[0]?.unitIds).toEqual([]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-generated", rank: 1, score: 0.8, text },
    ]);
  });

  it("keeps edited chunks uncitable despite a non-empty source range", async () => {
    const markdown = "Original evidence.";
    const text = "Edited evidence.";
    const result = retrieveResult({
      id: "result-edited",
      content: text,
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [
        {
          ...citation(markdown, markdown, "chunk-edited"),
          text,
          content_revision: 1,
          locatable: false,
        },
      ],
    });
    const getArtifact = vi.fn(() => Promise.reject(new Error("artifact must not load")));

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown, { getArtifact }) as never,
    );

    expect(getArtifact).not.toHaveBeenCalled();
    expect(context.units).toEqual([]);
    expect(context.results[0]?.unitIds).toEqual([]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-edited", rank: 1, score: 1, text },
    ]);
  });

  it("adopts child and parent citations and keeps uncovered content as residue", async () => {
    const childText = [
      "瀑布模型要求按顺序完成软件生命周期的各个阶段。",
      "![阶段图](local://private/waterfall.png)",
    ].join("\n");
    const parentText = ["阶段依次推进。", "评审通过后才能进入下一阶段。"].join("\n");
    const markdown = ["# 瀑布模型", childText, parentText].join("\n");
    const summaryText = "由查询扩展生成的小结。";
    const content = "瀑布模型要求生命周期阶段依次推进。";
    const result = retrieveResult({
      id: "result-1",
      content,
      match_type: "parent_chunk",
      sub_chunk_id: ["chunk-a", "chunk-b"],
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [
        citation(markdown, childText, "chunk-a", { chunkType: "child" }),
        citation(markdown, parentText, "chunk-b", { chunkType: "parent_text" }),
        uncitableCitation(summaryText, "chunk-summary"),
      ],
    });

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown) as never,
    );

    expect(context.units.map((unit) => unit.text)).toEqual([
      "瀑布模型要求按顺序完成软件生命周期的各个阶段。",
      "阶段依次推进。",
      "评审通过后才能进入下一阶段。",
    ]);
    expect(context.units.some((unit) => unit.text.includes("local://"))).toBe(false);
    expect(context.units.map((unit) => unit.spans[0]?.source.text)).toEqual(
      context.units.map((unit) => unit.rawSnapshot),
    );
    expect(context.units.map((unit) => unit.spans[0]?.chunkId)).toEqual([
      "chunk-a",
      "chunk-b",
      "chunk-b",
    ]);
    expect(context.results[0]?.unitIds).toEqual([1, 2, 3]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-1", rank: 1, score: 1, text: summaryText },
      { resultId: "result-1", rank: 1, score: 1, text: content },
    ]);
    expect(context.snapshots[0]?.content).toBe(content);
  });

  it.each([
    ["abc", ["b", "ac"]],
    ["Alpha. Beta.", ["Alpha.", "Beta."]],
  ])("keeps complete content %s despite multiple overlapping or partial citations", async (content, texts) => {
    const result = retrieveResult({
      id: "result-coverage",
      content,
      citations: texts.map((text, index) => uncitableCitation(text, `chunk-${index}`)),
    });
    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService("") as never,
    );
    expect(context.uncitableContexts.map((item) => item.text)).toEqual([...texts, content]);
    expect(context.units).toEqual([]);
  });

  it("removes parsed image destinations from both content and unlocatable citations at serialization", async () => {
    const result = retrieveResult({
      id: "result-images",
      content: 'Body ![x](<local://content/a (1).png> "title") and `![code](example.png)`.',
      citations: [
        uncitableCitation('Unique ![x][img]\n\n[img]: local://citation/p.png "title"', "a"),
      ],
    });
    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService("") as never,
    );
    const prompt = serializeGenerationInput({ query: "q", history: [], retrieval: context });
    expect(prompt).toContain("Body");
    expect(prompt).toContain("Unique");
    expect(prompt).toContain("![code](example.png)");
    expect(prompt).not.toContain("local://");
    expect(context.units).toEqual([]);
  });

  it("deduplicates exact uncitable text only within each result", async () => {
    const result = retrieveResult({
      id: "result-1",
      content: "same",
      citations: [
        uncitableCitation("same", "a"),
        uncitableCitation("same", "b"),
        uncitableCitation("unique", "c"),
      ],
    });
    const context = await buildRetrievalContext(
      [result, { ...result, id: "result-2" }],
      new Set(["knowledge-1"]),
      artifactService("") as never,
    );
    expect(context.uncitableContexts.map((item) => [item.resultId, item.text])).toEqual([
      ["result-1", "same"],
      ["result-1", "unique"],
      ["result-2", "same"],
      ["result-2", "unique"],
    ]);
  });

  it("keeps complete content even when contained in a located parent citation", async () => {
    const markdown = "Alpha. Beta.";
    const result = retrieveResult({
      id: "result-1",
      content: "Beta.",
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [citation(markdown, "Alpha. Beta.", "chunk-a")],
    });

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown) as never,
    );

    expect(context.units.map((unit) => unit.text)).toEqual(["Alpha.", "Beta."]);
    expect(context.uncitableContexts.map((item) => item.text)).toEqual(["Beta."]);
    const prompt = serializeGenerationInput({ query: "q", history: [], retrieval: context });
    expect(prompt.match(/Beta\./g)).toHaveLength(2);
    expect(prompt).toContain('<context result-id="result-1"');
  });

  it("converts rune ranges before locating supplementary-plane evidence", async () => {
    const prefix = "😀𠮷 prefix\n";
    const citationText = "Before 😀. After evidence.";
    const markdown = `${prefix}${citationText}`;
    const result = retrieveResult({
      id: "result-unicode",
      content: citationText,
      sub_chunk_id: ["chunk-unicode"],
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [citation(markdown, citationText, "chunk-unicode")],
    });

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown) as never,
    );

    expect(context.units.map((unit) => unit.text)).toEqual(["Before 😀.", "After evidence."]);
    expect(context.units.map((unit) => unit.spans[0]?.source)).toEqual([
      {
        start: prefix.length,
        end: prefix.length + "Before 😀.".length,
        text: "Before 😀.",
      },
      {
        start: prefix.length + "Before 😀. ".length,
        end: markdown.length,
        text: "After evidence.",
      },
    ]);
    expect(context.uncitableContexts.map((item) => item.text)).toEqual([citationText]);
  });

  it("rejects invalid rune ranges without guessing", async () => {
    const markdown = "😀 Exact evidence.";
    const ranges = [
      [-1, 1],
      [2, 1],
      [0.5, 2],
      [0, runeLength(markdown) + 1],
    ];
    const results = ranges.map(([start_at, end_at], index) =>
      retrieveResult({
        id: `result-${index}`,
        parse_attempt: 3,
        artifact_sha256: sha256(markdown),
        artifact_available: true,
        citations: [
          {
            text: "Exact evidence.",
            chunk_id: `chunk-${index}`,
            knowledge_id: "knowledge-1",
            start_at,
            end_at,
            content_revision: 0,
            chunk_type: "child",
            locatable: true,
          },
        ],
      }),
    );

    const context = await buildRetrievalContext(
      results,
      new Set(["knowledge-1"]),
      artifactService(markdown) as never,
    );

    expect(context.units).toEqual([]);
    expect(context.uncitableContexts.map((item) => item.resultId)).toEqual([
      "result-0",
      "result-1",
      "result-2",
      "result-3",
    ]);
  });

  it("keeps results without citations as complete uncitable context", async () => {
    const result = retrieveResult({
      id: "result-1",
      content: "Complete provider context <unsafe>.",
      score: 0.5,
    });
    const context = await buildRetrievalContext([result], new Set(["knowledge-1"]), {
      client: { knowledge: {} },
    } as never);

    expect(context.units).toEqual([]);
    expect(context.results[0]?.unitIds).toEqual([]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-1", rank: 1, score: 0.5, text: result.content },
    ]);
  });

  it("degrades to uncitable text when the artifact revision drifted from the citation", async () => {
    const markdown = "Alpha. Beta.";
    const result = retrieveResult({
      id: "result-drift",
      content: "Alpha.",
      parse_attempt: 3,
      artifact_sha256: sha256("an older revision"),
      artifact_available: true,
      citations: [citation(markdown, "Alpha.", "chunk-a")],
    });

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown) as never,
    );

    expect(context.units).toEqual([]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-drift", rank: 1, score: 1, text: "Alpha." },
    ]);
  });

  it("does not load artifacts the provider reports as unavailable", async () => {
    const markdown = "Alpha. Beta.";
    const result = retrieveResult({
      id: "result-unavailable",
      content: "Beta.",
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: false,
      citations: [citation(markdown, "Alpha.", "chunk-a"), citation(markdown, "Beta.", "chunk-b")],
    });
    const getArtifact = vi.fn();

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown, { getArtifact }) as never,
    );

    expect(getArtifact).not.toHaveBeenCalled();
    expect(context.units).toEqual([]);
    expect(context.uncitableContexts.map((item) => item.text)).toEqual(["Alpha.", "Beta."]);
  });

  it("locates citations when the image manifest is unavailable", async () => {
    const markdown = "Alpha. Beta.";
    const getArtifact = vi.fn((_id: string, type: string, params?: { attempt?: number }) =>
      type === "markdown"
        ? Promise.resolve({
            knowledge_id: "knowledge-1",
            content: markdown,
            parse_attempt: params?.attempt ?? 1,
          })
        : Promise.reject(new Error("image manifest not found")),
    );
    const result = retrieveResult({
      id: "result-1",
      content: "Alpha.",
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [citation(markdown, "Alpha.", "chunk-a")],
    });

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown, { getArtifact }) as never,
    );

    expect(context.units.map((unit) => unit.text)).toEqual(["Alpha."]);
    expect(context.units[0]?.spans[0]?.source).toEqual({ start: 0, end: 6, text: "Alpha." });
    expect(context.units[0]?.spans[0]?.revision.imageManifestSha256).toBeNull();
    expect(context.uncitableContexts.map((item) => item.text)).toEqual(["Alpha."]);
  });

  it("loads one artifact per knowledge and parse attempt", async () => {
    const markdown = "Alpha. Beta.";
    const getArtifact = vi.fn((_id: string, type: string, params?: { attempt?: number }) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? markdown : "{}",
        parse_attempt: params?.attempt ?? 1,
      }),
    );
    const result = (id: string, parseAttempt: number) =>
      retrieveResult({
        id,
        parse_attempt: parseAttempt,
        artifact_sha256: sha256(markdown),
        artifact_available: true,
        citations: [citation(markdown, "Alpha.", "chunk-a")],
      });

    await buildRetrievalContext(
      [result("result-1", 3), result("result-2", 3), result("result-3", 2)],
      new Set(["knowledge-1"]),
      artifactService(markdown, { getArtifact }) as never,
    );

    expect(getArtifact.mock.calls.filter((call) => call[1] === "markdown")).toHaveLength(2);
    expect(
      getArtifact.mock.calls
        .filter((call) => call[1] === "markdown")
        .map((call) => (call[2] as { attempt?: number } | undefined)?.attempt),
    ).toEqual([3, 2]);
  });

  it("drops citations without a knowledge identity instead of failing the turn", async () => {
    const markdown = "Alpha. Beta.";
    const result = retrieveResult({
      id: "result-1",
      content: "Alpha.",
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [
        citation(markdown, "Alpha.", "chunk-a"),
        { ...citation(markdown, "Beta.", "chunk-b"), knowledge_id: undefined as never },
      ],
    });

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown) as never,
    );

    expect(context.units.map((unit) => unit.text)).toEqual(["Alpha."]);
    expect(context.uncitableContexts.map((item) => item.text)).toEqual(["Alpha."]);
  });

  it("counts locatable citations that project no unit", async () => {
    const markdown = "![阶段图](local://private/waterfall.png)";
    const result = retrieveResult({
      id: "result-image",
      content: markdown,
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [citation(markdown, markdown, "chunk-image")],
    });

    const context = await buildRetrievalContext(
      [result],
      new Set(["knowledge-1"]),
      artifactService(markdown) as never,
    );

    expect(context.units).toEqual([]);
    expect(context.emptyCitationCount).toBe(1);
  });

  it("locates parent and child citations without looking up either chunk", async () => {
    const markdown = "Parent text. Child text.";
    const result = retrieveResult({
      id: "result-parent",
      content: "Child text.",
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [
        citation(markdown, "Parent text.", "chunk-parent", { chunkType: "parent_text" }),
        citation(markdown, "Child text.", "chunk-child"),
      ],
    });
    const getChunk = vi.fn(() => {
      throw new Error("chunk lookup must not be called");
    });

    const context = await buildRetrievalContext([result], new Set(["knowledge-1"]), {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: (id: string, type: string, params?: { attempt?: number }) =>
            Promise.resolve({
              knowledge_id: id,
              content: type === "markdown" ? markdown : "{}",
              parse_attempt: params?.attempt ?? 1,
            }),
          getChunk,
        },
      },
    } as never);

    expect(context.units.map((unit) => unit.text)).toEqual(["Parent text.", "Child text."]);
    expect(getChunk).not.toHaveBeenCalled();
    expect(context.units.map((unit) => unit.spans[0]?.chunkId)).toEqual([
      "chunk-parent",
      "chunk-child",
    ]);
  });

  it("keeps evidence for different knowledge documents separate without chunk lookups", async () => {
    const markdown = "Alpha.";
    const getChunk = vi.fn(() => {
      throw new Error("chunk lookup must not be called");
    });
    const result = (knowledgeId: string) =>
      retrieveResult({
        id: `result-${knowledgeId}`,
        knowledge_id: knowledgeId,
        content: "Alpha.",
        parse_attempt: 3,
        artifact_sha256: sha256(markdown),
        artifact_available: true,
        citations: [citation(markdown, "Alpha.", "shared-chunk", { knowledgeId })],
      });

    const context = await buildRetrievalContext(
      [result("knowledge-1"), result("knowledge-2")],
      new Set(["knowledge-1", "knowledge-2"]),
      {
        workspaceId: 1,
        client: {
          knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
          knowledge: {
            get: async (id: string) => ({
              id,
              title: "Document",
              tenant_id: 1,
              knowledge_base_id: "kb-1",
            }),
            getArtifact: (id: string, type: string, params?: { attempt?: number }) =>
              Promise.resolve({
                knowledge_id: id,
                content: type === "markdown" ? markdown : "{}",
                parse_attempt: params?.attempt ?? 1,
              }),
            getChunk,
          },
        },
      } as never,
    );

    expect(getChunk).not.toHaveBeenCalled();
    expect(context.units.map((unit) => unit.spans[0]?.documentId)).toEqual([
      "knowledge-1",
      "knowledge-2",
    ]);
  });

  it("locates parent text even when chunk lookup is unavailable", async () => {
    const markdown = "Alpha.";
    const getChunk = vi.fn(async () => {
      throw new Error("parent chunks are not served by id");
    });
    const result = retrieveResult({
      id: "result-1",
      content: "Alpha.",
      parse_attempt: 3,
      artifact_sha256: sha256(markdown),
      artifact_available: true,
      citations: [citation(markdown, "Alpha.", "parent-chunk", { chunkType: "parent_text" })],
    });

    const context = await buildRetrievalContext([result], new Set(["knowledge-1"]), {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async (id: string) => ({
            id,
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: (id: string, type: string, params?: { attempt?: number }) =>
            Promise.resolve({
              knowledge_id: id,
              content: type === "markdown" ? markdown : "{}",
              parse_attempt: params?.attempt ?? 1,
            }),
          getChunk,
        },
      },
    } as never);

    expect(getChunk).not.toHaveBeenCalled();
    expect(context.units.length).toBeGreaterThan(0);
  });

  it("rejects citations whose knowledge identity escapes the request scope", async () => {
    const markdown = "Alpha.";
    const result = retrieveResult({
      id: "result-1",
      content: "Alpha.",
      citations: [citation(markdown, "Alpha.", "chunk-a", { knowledgeId: "knowledge-2" })],
    });

    await expect(
      buildRetrievalContext([result], new Set(["knowledge-1"]), artifactService(markdown) as never),
    ).rejects.toThrow("Invalid knowledge scope");
  });
});
