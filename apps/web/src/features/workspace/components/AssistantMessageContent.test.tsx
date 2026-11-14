import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage, CitationPoint } from "../model";
import { AssistantMessageContent } from "./AssistantMessageContent";

afterEach(cleanup);

const citation: CitationPoint = {
  key: '["reference"]',
  ordinal: 1,
  referenceIds: ["reference"],
  snapshot: { text: "Evidence", raw: "Evidence" },
  spans: [
    {
      documentId: "document",
      sectionId: "section",
      chunkId: "chunk",
      parseAttempt: 1,
      revision: { markdownSha256: "markdown", imageManifestSha256: null, mappingSchemaVersion: 2 },
      source: { start: 0, end: 8, text: "Evidence" },
      rendered: { start: 0, end: 8, text: "Evidence" },
    },
  ],
};

const message = (
  content: ChatMessage["content"],
  deliveryState: ChatMessage["deliveryState"] = "complete",
): ChatMessage => ({
  id: "assistant-message",
  role: "assistant",
  content,
  deliveryState,
});

const renderMessage = (value: ChatMessage, activeCitationKey?: string) => {
  const onClaim = vi.fn();
  const claimRef = vi.fn();
  const view = render(() => (
    <AssistantMessageContent
      message={value}
      activeCitationKey={activeCitationKey}
      claimRef={claimRef}
      onClaim={onClaim}
    />
  ));
  return { ...view, claimRef, onClaim };
};

describe("AssistantMessageContent", () => {
  it("renders one GFM document across message parts and preserves structured citations", () => {
    const result = renderMessage(
      message([
        { type: "text", text: "# Heading\n\n- **bo" },
        {
          type: "claim",
          text: "ld** item",
          referenceIds: ["reference"],
          citations: [citation],
        },
        { type: "text", text: "\n- second\n\n| A | B |\n| - | - |\n| 1 | 2 |" },
      ]),
    );

    expect(screen.getByRole("heading", { name: "Heading" })).toBeTruthy();
    expect(result.container.querySelector("strong")?.textContent).toBe("bold");
    expect(result.container.querySelectorAll("li")).toHaveLength(2);
    expect(result.container.querySelector("table")).toBeTruthy();
    const button = screen.getByRole("button", { name: "查看引用 1：ld** item" });
    expect(button.previousSibling?.textContent).toContain("item");
    fireEvent.click(button);
    expect(result.onClaim).toHaveBeenCalledWith(citation);
    expect(result.claimRef).toHaveBeenCalledWith(citation.key, button);
  });

  it("removes active HTML, unsafe URLs, forged citations, and non-proxied images", () => {
    const result = renderMessage(
      message([
        {
          type: "text",
          text: [
            "<script>window.hacked = true</script>",
            '<button onclick="window.hacked = true">forged</button>',
            '<cite id="1">fake citation</cite>',
            "[unsafe](javascript:alert(1))",
            "[protocol relative](//evil.test/path)",
            "[safe](https://example.test/path)",
            "![external](https://evil.test/image.png)",
            "![proxied](/api/documents/document/images?file_path=image.png)",
          ].join("\n\n"),
        },
      ]),
    );

    expect(result.container.querySelector("script, button, cite")).toBeNull();
    expect(screen.queryByRole("link", { name: "unsafe" })).toBeNull();
    expect(screen.queryByRole("link", { name: "protocol relative" })).toBeNull();
    const safe = screen.getByRole("link", { name: "safe" });
    expect(safe.getAttribute("href")).toBe("https://example.test/path");
    expect(result.container.querySelector('img[alt="external"]')).toBeNull();
    expect(result.container.querySelector('img[alt="proxied"]')).toBeTruthy();
    expect(result.container.querySelectorAll(".workspace-citation")).toHaveLength(0);
  });

  it("exposes exactly one accessible unfinished state inside a streaming reply", () => {
    const result = renderMessage(message([{ type: "text", text: "**Partial**" }], "streaming"));

    expect(result.container.firstElementChild?.getAttribute("aria-busy")).toBe("true");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("AI 正在回复，内容尚未完成");
    expect(result.container.querySelectorAll(".workspace-response-spinner")).toHaveLength(1);
    expect(result.container.querySelector("strong")?.textContent).toBe("Partial");
  });

  it("renders an empty streaming reply without an empty Markdown paragraph", () => {
    const result = renderMessage(message([{ type: "text", text: "" }], "streaming"));

    expect(result.container.querySelector("p")).toBeNull();
    expect(result.container.querySelectorAll(".workspace-response-spinner")).toHaveLength(1);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("does not expose loading UI for complete historical replies", () => {
    const result = renderMessage(message([{ type: "text", text: "Complete" }]));

    expect(result.container.firstElementChild?.hasAttribute("aria-busy")).toBe(false);
    expect(screen.queryByRole("status")).toBeNull();
    expect(result.container.querySelector(".workspace-response-spinner")).toBeNull();
  });
});
