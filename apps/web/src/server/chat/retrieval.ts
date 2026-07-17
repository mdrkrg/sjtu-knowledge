import { zookeeperSections } from "../documents/catalog";
export interface RetrievedChunk {
  documentId: string;
  sectionId: string;
  text: string;
  start: number;
  end: number;
  score: number;
}
const words = (value: string): Set<string> => new Set(value.toLowerCase().match(/\w+/g) ?? []);
export function retrieve(query: string, documentIds: string[], limit = 6): RetrievedChunk[] {
  if (!documentIds.includes("zookeeper")) return [];
  const tokens = words(query);
  let candidates = zookeeperSections.flatMap((section, sectionIndex) => {
    if (["zookeeper-title", "zookeeper-references"].includes(section.id)) return [];
    return [...section.markdown.matchAll(/[^.!?]+[.!?](?:\s+|$)|[^.!?]+$/gs)].flatMap((match) => {
      const text = match[0].trim();
      if (!text || text.startsWith("#")) return [];
      const start = (match.index ?? 0) + match[0].length - match[0].trimStart().length;
      return [
        {
          score: [...tokens].filter((word) => words(text).has(word)).length,
          sectionIndex,
          section,
          text,
          start,
        },
      ];
    });
  });
  if (!candidates.some((candidate) => candidate.score))
    candidates = candidates.filter(({ section }) =>
      ["zookeeper-abstract", "zookeeper-1-introduction"].includes(section.id),
    );
  return candidates
    .sort((a, b) => b.score - a.score || a.sectionIndex - b.sectionIndex || a.start - b.start)
    .slice(0, limit)
    .map(({ section, text, start, score }) => ({
      documentId: "zookeeper",
      sectionId: section.id,
      text,
      start,
      end: start + text.length,
      score,
    }));
}
