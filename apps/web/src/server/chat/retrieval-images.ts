import { markdownCodeRanges } from "../documents/markdown-code";

/** Remove images while preserving code and shared link definitions. */
export function withoutRetrievalImages(source: string): string {
  let cursor = 0;
  let result = "";
  for (const range of markdownCodeRanges(source).retrievalImages) {
    if (range.end <= cursor) continue;
    result += source.slice(cursor, range.start);
    cursor = range.end;
  }
  return result + source.slice(cursor);
}
