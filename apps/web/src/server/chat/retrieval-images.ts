import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

interface Range {
  start: number;
  end: number;
}

/** Image syntax ranges in original Markdown; code and shared link definitions are preserved. */
export function retrievalImageRanges(source: string): Range[] {
  const tree = fromMarkdown(source, {
    extensions: [
      gfm(),
      {
        disable: { null: ["gfmFootnoteDefinition", "gfmFootnoteCall", "gfmPotentialFootnoteCall"] },
      },
    ],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const ranges: Range[] = [];
  const imageReferences = new Set<string>();
  const linkReferences = new Set<string>();
  const definitions: { identifier: string; range: Range }[] = [];
  const rangeOf = (node: Nodes): Range | undefined => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    return start === undefined || end === undefined ? undefined : { start, end };
  };
  const visit = (node: Nodes) => {
    const range = rangeOf(node);
    if (node.type === "image" || node.type === "imageReference") {
      if (range) ranges.push(range);
      if (node.type === "imageReference") imageReferences.add(node.identifier);
    } else if (node.type === "linkReference") {
      linkReferences.add(node.identifier);
    } else if (node.type === "definition" && range) {
      definitions.push({ identifier: node.identifier, range });
    } else if (node.type === "html" && range) {
      const html = source.slice(range.start, range.end);
      // Only a whole tag is unambiguous: HTML blocks may contain comments or script text.
      const match = /^\s*(<img\b(?:[^>"']|"[^"]*"|'[^']*')*>)\s*$/i.exec(html);
      if (match) {
        const start = range.start + html.indexOf(match[1]);
        ranges.push({ start, end: start + match[1].length });
      }
    }
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  for (const definition of definitions) {
    if (imageReferences.has(definition.identifier) && !linkReferences.has(definition.identifier))
      ranges.push(definition.range);
  }
  return ranges.sort((a, b) => a.start - b.start);
}

export function withoutRetrievalImages(source: string): string {
  let cursor = 0;
  let result = "";
  for (const range of retrievalImageRanges(source)) {
    if (range.end <= cursor) continue;
    result += source.slice(cursor, range.start);
    cursor = range.end;
  }
  return result + source.slice(cursor);
}
