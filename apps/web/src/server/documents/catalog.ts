import type { DocumentResponse, DocumentSection } from "@/shared/contracts";
import fixture from "./fixtures/zookeeper.md?raw";

const HEADING_IDS: Record<string, string> = {
  "ZooKeeper: Wait-free coordination for Internet-scale systems": "zookeeper-title",
  Abstract: "zookeeper-abstract",
  "1 Introduction": "zookeeper-1-introduction",
  "2 The ZooKeeper service": "zookeeper-2-the-zookeeper-service",
  "2.1 Service overview": "zookeeper-2-1-service-overview",
  "2.2 Client API": "zookeeper-2-2-client-api",
  "2.3 ZooKeeper guarantees": "zookeeper-2-3-zookeeper-guarantees",
  "2.4 Examples of primitives": "zookeeper-2-4-examples-of-primitives",
  "3 ZooKeeper Applications": "zookeeper-3-zookeeper-applications",
  "4 ZooKeeper Implementation": "zookeeper-4-zookeeper-implementation",
  "4.1 Request Processor": "zookeeper-4-1-request-processor",
  "4.2 Atomic Broadcast": "zookeeper-4-2-atomic-broadcast",
  "4.3 Replicated Database": "zookeeper-4-3-replicated-database",
  "4.4 Client-Server Interactions": "zookeeper-4-4-client-server-interactions",
  "5 Evaluation": "zookeeper-5-evaluation",
  "5.1 Throughput": "zookeeper-5-1-throughput",
  "5.2 Latency of requests": "zookeeper-5-2-latency-of-requests",
  "5.3 Performance of barriers": "zookeeper-5-3-performance-of-barriers",
  "6 Related work": "zookeeper-6-related-work",
  "7 Conclusions": "zookeeper-7-conclusions",
  Acknowledgements: "zookeeper-acknowledgements",
  References: "zookeeper-references",
};
const headingPattern = /^(#{1,6})\s+(.+?)\s*$/gm;

export const zookeeperSections: DocumentSection[] = [...fixture.matchAll(headingPattern)].map(
  (match, index, matches) => {
    const heading = match[2];
    const id = HEADING_IDS[heading];
    if (!id) throw new Error(`Missing stable section ID for heading: ${heading}`);
    const start = match.index ?? 0;
    const end =
      index + 1 < matches.length ? (matches[index + 1].index ?? fixture.length) : fixture.length;
    return { id, heading, level: match[1].length, markdown: fixture.slice(start, end) };
  },
);
export const zookeeperDocument: DocumentResponse = {
  id: "zookeeper",
  name: "ZooKeeper: Wait-free coordination for Internet-scale systems",
  sections: zookeeperSections,
};
export function getDocument(documentId: string): DocumentResponse {
  if (documentId === "zookeeper") return zookeeperDocument;
  throw new Error(`Unknown document: ${documentId}`);
}
