import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

interface Range {
  start: number;
  end: number;
}

export interface MarkdownImage extends Range {
  url: string;
  alt: string;
  title: string | null;
}

export interface MarkdownCodeRanges {
  code: Range[];
  fences: Range[];
  inline: Range[];
  fenceLines: Set<number>;
  images: MarkdownImage[];
  retrievalImages: Range[];
}

/** Locate code and images in original UTF-16 coordinates. */
export function markdownCodeRanges(source: string): MarkdownCodeRanges {
  const code: Range[] = [];
  const fences: Range[] = [];
  const inline: Range[] = [];
  const fenceLines = new Set<number>();
  const images: MarkdownImage[] = [];
  const retrievalImages: Range[] = [];
  const imageReferences = new Set<string>();
  const linkReferences = new Set<string>();
  const definitions = new Map<string, { url: string; title: string | null }>();
  const definitionRanges: { identifier: string; range: Range }[] = [];
  const references: { identifier: string; alt: string; range: Range }[] = [];
  const identifier = (value: string) => value.replace(/\s+/g, " ").toUpperCase();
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
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    const range = start === undefined || end === undefined ? undefined : { start, end };
    if (node.type === "code" || node.type === "inlineCode") {
      if (range) {
        code.push(range);
        (node.type === "code" ? fences : inline).push(range);
      }
    } else if (node.type === "image" && range) {
      images.push({ ...range, url: node.url, alt: node.alt ?? "", title: node.title ?? null });
      retrievalImages.push(range);
    } else if (node.type === "imageReference" && range) {
      const key = identifier(node.identifier);
      imageReferences.add(key);
      references.push({ identifier: key, alt: node.alt ?? "", range });
      retrievalImages.push(range);
    } else if (node.type === "linkReference") {
      linkReferences.add(identifier(node.identifier));
    } else if (node.type === "definition" && range) {
      const key = identifier(node.identifier);
      definitionRanges.push({ identifier: key, range });
      if (!definitions.has(key)) definitions.set(key, { url: node.url, title: node.title ?? null });
    } else if (node.type === "html" && range) {
      const html = source.slice(range.start, range.end);
      const match = /^\s*(<img\b(?:[^>"']|"[^"]*"|'[^']*')*>)\s*$/i.exec(html);
      if (match) {
        const start = range.start + html.indexOf(match[1]);
        retrievalImages.push({ start, end: start + match[1].length });
      }
    }
    if ("children" in node) for (const child of node.children) collect(child);
  };
  collect(tree);
  for (const reference of references) {
    const definition = definitions.get(reference.identifier);
    if (definition)
      images.push({
        ...reference.range,
        url: definition.url,
        title: definition.title,
        alt: reference.alt,
      });
  }
  for (const definition of definitionRanges) {
    if (imageReferences.has(definition.identifier) && !linkReferences.has(definition.identifier))
      retrievalImages.push(definition.range);
  }
  images.sort((a, b) => a.start - b.start);
  retrievalImages.sort((a, b) => a.start - b.start);
  return { code, fences, inline, fenceLines, images, retrievalImages };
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
