import type { DocumentResponse, DocumentSection } from "@/shared/contracts";
import { createWeKnoraService, type WeKnoraService } from "../weknora/client";
import fixture from "./fixtures/zookeeper.md?raw";

const headingPattern = /^(#{1,6})\s+(.+?)\s*$/gm;
const storageImagePattern = /!\[([^\]]*)\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g;
const storagePathPattern = /^(?:local|minio|s3|tos|oss|ks3|obs|cos):\/\//;

function rewriteArtifactImages(markdown: string, documentId: string): string {
  return markdown.replace(storageImagePattern, (_node, alt: string, destination: string) => {
    if (!storagePathPattern.test(destination)) return "";
    return `![${alt}](/api/documents/${encodeURIComponent(documentId)}/images?file_path=${encodeURIComponent(destination)})`;
  });
}

function sectionsFromArtifact(documentId: string, markdown: string): DocumentSection[] {
  const headings = [...markdown.matchAll(headingPattern)];
  const boundaries = headings.length ? headings.map((match) => match.index ?? 0) : [0];
  const sections: DocumentSection[] = [];
  if (headings[0]?.index) {
    sections.push({
      id: `${documentId}-0`,
      heading: "",
      level: 0,
      markdown: rewriteArtifactImages(markdown.slice(0, headings[0].index), documentId),
    });
  }
  for (let index = 0; index < headings.length; index++) {
    const match = headings[index];
    const start = boundaries[index];
    const end = index + 1 < headings.length ? boundaries[index + 1] : markdown.length;
    sections.push({
      id: `${documentId}-${sections.length}`,
      heading: match[2],
      level: match[1].length,
      markdown: rewriteArtifactImages(markdown.slice(start, end), documentId),
    });
  }
  if (!headings.length && markdown)
    sections.push({
      id: `${documentId}-0`,
      heading: "",
      level: 0,
      markdown: rewriteArtifactImages(markdown, documentId),
    });
  return sections;
}

export async function getDocument(
  documentId: string,
  service: WeKnoraService = createWeKnoraService(),
): Promise<DocumentResponse> {
  const [knowledge, artifact] = await Promise.all([
    service.client.knowledge.get(documentId),
    service.client.knowledge.getArtifact(documentId, "markdown"),
  ]);
  if (!artifact?.content || artifact.knowledge_id !== documentId)
    throw new Error(`Markdown artifact not found for document: ${documentId}`);
  return {
    id: knowledge.id,
    name: knowledge.title || knowledge.file_name || knowledge.id,
    sections: sectionsFromArtifact(documentId, artifact.content),
  };
}

const fixtureSectionIds: Record<string, string> = {
  "ZooKeeper: Wait-free coordination for Internet-scale systems": "zookeeper-title",
  Abstract: "zookeeper-abstract",
  "1 Introduction": "zookeeper-1-introduction",
  References: "zookeeper-references",
};

// Temporary retrieval-test fixture; removed with the final fixture slice.
export const zookeeperSections: DocumentSection[] = sectionsFromArtifact("zookeeper", fixture).map(
  (section, index) => ({
    ...section,
    id: fixtureSectionIds[section.heading] ?? `zookeeper-fixture-${index}`,
  }),
);
export const zookeeperDocument: DocumentResponse = {
  id: "zookeeper",
  name: "ZooKeeper: Wait-free coordination for Internet-scale systems",
  sections: zookeeperSections,
};
