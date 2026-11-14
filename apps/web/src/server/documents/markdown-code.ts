import { marked, type Token, type Tokens } from "marked";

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

interface SourceView {
  text: string;
  positions: number[];
}

function tableCells(row: SourceView): SourceView[] {
  const cells: SourceView[] = [];
  let start = 0;
  for (let index = 0; index < row.text.length; index += 1) {
    if (row.text[index] !== "|") continue;
    let slashes = 0;
    for (let previous = index - 1; previous >= 0 && row.text[previous] === "\\"; previous -= 1)
      slashes += 1;
    if (slashes % 2) continue;
    cells.push({
      text: row.text.slice(start, index),
      positions: row.positions.slice(start, index),
    });
    start = index + 1;
  }
  cells.push({ text: row.text.slice(start), positions: row.positions.slice(start) });
  if (cells.length > 1 && !cells[0].text.trim()) cells.shift();
  if (cells.length > 1 && !cells.at(-1)?.text.trim()) cells.pop();
  return cells;
}

// Marked removes container prefixes from nested token text. Match each line
// back to its parent so token ranges still refer to the original source.
function sourceView(
  parent: SourceView,
  text: string,
  from = 0,
  escapes = "",
  expandTabs = false,
): { view: SourceView; end: number } | undefined {
  const exact = parent.text.indexOf(text, from);
  if (exact >= 0 && !escapes && !expandTabs) {
    return {
      view: { text, positions: parent.positions.slice(exact, exact + text.length) },
      end: exact + text.length,
    };
  }
  const positions: number[] = [];
  let cursor = from;
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const end = parent.text.indexOf("\n", cursor);
    const parentEnd = end < 0 ? parent.text.length : end;
    const parentLine = parent.text.slice(cursor, parentEnd);
    let found = parentLine.indexOf(line);
    let linePositions = parent.positions.slice(cursor, parentEnd);
    if (escapes || expandTabs) {
      let expanded = "";
      const expandedPositions: number[] = [];
      for (let char = cursor; char < parentEnd; char += 1) {
        const next = parent.text[char + 1];
        if (parent.text[char] === "\\" && next && escapes.includes(next)) char += 1;
        const value = expandTabs && parent.text[char] === "\t" ? "    " : parent.text[char];
        expanded += value;
        for (let part = 0; part < value.length; part += 1)
          expandedPositions.push(parent.positions[char]);
      }
      const transformed = expanded.indexOf(line);
      if (
        transformed >= 0 &&
        (found < 0 || expandedPositions[transformed] <= linePositions[found])
      ) {
        found = transformed;
        linePositions = expandedPositions;
      }
    }
    if (found < 0) return undefined;
    for (let char = 0; char < line.length; char += 1) positions.push(linePositions[found + char]);
    if (line.length) {
      const last = linePositions[found + line.length - 1];
      cursor = parent.positions.indexOf(last, cursor) + 1;
    }
    if (index < lines.length - 1) {
      const newline = parent.text.indexOf("\n", cursor);
      if (newline < 0) return undefined;
      positions.push(parent.positions[newline]);
      cursor = newline + 1;
    }
  }
  return { view: { text, positions }, end: cursor };
}

/** Locate code using the renderer's Markdown block and inline grammar. */
export function markdownCodeRanges(source: string): MarkdownCodeRanges {
  const code: Range[] = [];
  const fences: Range[] = [];
  const inline: Range[] = [];
  const fenceLines = new Set<number>();

  // Marked normalizes CR/CRLF before block lexing. Keep boundaries in the
  // original UTF-16 source so projected spans still exact-slice the artifact.
  let normalized = "";
  const positions: number[] = [];
  for (let index = 0; index < source.length; index += 1) {
    positions.push(index);
    if (source[index] === "\r") {
      if (source[index + 1] === "\n") index += 1;
      normalized += "\n";
    } else normalized += source[index];
  }
  const sourceRange = (view: SourceView): Range => ({
    start: view.positions[0],
    end: view.positions[view.positions.length - 1] + 1,
  });

  const collectInline = (view: SourceView, tokens: readonly Token[], escapes = "") => {
    let cursor = 0;
    for (const token of tokens) {
      const match = sourceView(view, token.raw, cursor, escapes);
      if (!match) continue;
      cursor = match.end;
      if (token.type === "codespan") {
        const found = sourceRange(match.view);
        inline.push(found);
        code.push(found);
      } else if (token.type !== "image" && "tokens" in token && Array.isArray(token.tokens)) {
        collectInline(match.view, token.tokens, token.type === "link" ? "[]" : escapes);
      }
    }
  };

  const collectBlocks = (view: SourceView, tokens: readonly Token[]) => {
    let cursor = 0;
    for (const token of tokens) {
      // Task markers are already absent from list_item.text. Matching them
      // here could consume an identical marker inside the item's code text.
      if (token.type === "checkbox") continue;
      // Marked can replace a list's EOF space/tab with a synthetic newline.
      // Retry without that terminator instead of inventing a source offset.
      const match =
        sourceView(view, token.raw, cursor) ??
        (token.type === "list" && token.raw.endsWith("\n")
          ? sourceView(view, token.raw.slice(0, -1), cursor)
          : undefined);
      if (!match) continue;
      cursor = match.end;
      const block = match.view;
      if (token.type === "code") {
        const found = sourceRange(block);
        fences.push(found);
        code.push(found);
        if (token.codeBlockStyle === "indented") continue;
        const lines = [...token.raw.matchAll(/[^\n]+/g)];
        const lineStart = (index: number) =>
          Math.max(
            source.lastIndexOf("\n", block.positions[index] - 1),
            source.lastIndexOf("\r", block.positions[index] - 1),
          ) + 1;
        if (lines.length) fenceLines.add(lineStart(lines[0].index));
        const opening = /^ {0,3}(`{3,}|~{3,})/.exec(lines[0]?.[0] ?? "")?.[1];
        const closing = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines.at(-1)?.[0] ?? "")?.[1];
        if (
          lines.length > 1 &&
          opening &&
          closing &&
          closing[0] === opening[0] &&
          closing.length >= opening.length
        )
          fenceLines.add(lineStart(lines.at(-1)?.index ?? 0));
      } else if (token.type === "list") {
        collectBlocks(block, token.items);
      } else if (token.type === "list_item" || token.type === "blockquote") {
        const inner = sourceView(block, token.text, 0, "", true);
        if (inner && token.tokens) collectBlocks(inner.view, token.tokens);
      } else if (token.type === "table") {
        const lines = [...block.text.matchAll(/[^\n]+/g)];
        for (const [rowIndex, cells] of [token.header, ...token.rows].entries()) {
          const line = lines[rowIndex === 0 ? 0 : rowIndex + 1];
          if (!line) continue;
          const row = {
            text: line[0],
            positions: block.positions.slice(line.index, line.index + line[0].length),
          };
          const views = tableCells(row);
          for (const [index, cell] of cells.entries()) {
            if (!views[index]) continue;
            const cellView = sourceView(views[index], cell.text, 0, "|");
            if (cellView) collectInline(cellView.view, cell.tokens);
          }
        }
      } else if (
        "tokens" in token &&
        Array.isArray(token.tokens) &&
        "text" in token &&
        typeof token.text === "string"
      ) {
        const inner = sourceView(block, token.text);
        if (inner) collectInline(inner.view, token.tokens as Tokens.Generic[]);
      }
    }
  };
  collectBlocks({ text: normalized, positions }, marked.lexer(normalized));
  code.sort((a, b) => a.start - b.start);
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
