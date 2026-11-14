import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

interface Range {
  start: number;
  end: number;
}

export interface MarkdownCodeRanges {
  code: Range[];
  fences: Range[];
  inline: Range[];
  fenceLines: Set<number>;
}

/** Locate code in original UTF-16 coordinates, without rebuilding token offsets. */
export function markdownCodeRanges(source: string): MarkdownCodeRanges {
  const code: Range[] = [];
  const fences: Range[] = [];
  const inline: Range[] = [];
  const fenceLines = new Set<number>();
  const tree = fromMarkdown(source, {
    extensions: [
      gfm(),
      // The Marked renderer supports GFM tables/tasks, but not footnotes.
      {
        disable: { null: ["gfmFootnoteDefinition", "gfmFootnoteCall", "gfmPotentialFootnoteCall"] },
      },
    ],
    mdastExtensions: [
      gfmFromMarkdown(),
      {
        afterExit(token) {
          // Use grammar events for actual delimiters, including nested fences.
          if (token.type !== "codeFencedFence") return;
          fenceLines.add(
            Math.max(
              source.lastIndexOf("\n", token.start.offset - 1),
              source.lastIndexOf("\r", token.start.offset - 1),
            ) + 1,
          );
        },
      },
    ],
  });
  const collect = (node: Nodes) => {
    if (node.type === "code" || node.type === "inlineCode") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) {
        const range = { start, end };
        code.push(range);
        (node.type === "code" ? fences : inline).push(range);
      }
    } else if ("children" in node) {
      for (const child of node.children) collect(child);
    }
  };
  collect(tree);
  return { code, fences, inline, fenceLines };
}

/** Ranges are sorted and non-overlapping. */
export function firstCodeRange(ranges: readonly Range[], start: number): number {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ranges[middle].end <= start) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function overlapsCode(ranges: readonly Range[], start: number, end: number): boolean {
  const index = firstCodeRange(ranges, start);
  return index < ranges.length && ranges[index].start < end;
}

export function insideCode(ranges: readonly Range[], offset: number): boolean {
  return overlapsCode(ranges, offset - 1, offset) && overlapsCode(ranges, offset, offset + 1);
}
