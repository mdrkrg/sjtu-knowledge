import type { ChatMessage, ChatReference, CitationPoint, FileAsset, MessagePart } from "./model";

const sectionKey = (fileId: string, sectionId: string): string => `${fileId}\u0000${sectionId}`;
const citationKey = (referenceIds: readonly string[]): string => JSON.stringify(referenceIds);

const pointFromReferences = (
  references: readonly ChatReference[],
  evidence = references[0]?.evidence,
): Omit<CitationPoint, "ordinal"> | undefined => {
  const first = references[0];
  if (!first || !evidence) return undefined;
  const referenceIds = references.map((reference) => reference.id);
  return {
    key: citationKey(referenceIds),
    referenceIds,
    fileId: first.fileId,
    sectionId: first.sectionId,
    evidence,
  };
};

const validEvidence = (reference: ChatReference, markdown: string): boolean =>
  reference.evidence.start >= 0 &&
  reference.evidence.end > reference.evidence.start &&
  reference.evidence.end <= markdown.length &&
  markdown.slice(reference.evidence.start, reference.evidence.end) === reference.evidence.text;

const deriveClaimPoints = (
  referenceIds: readonly string[],
  referencesById: ReadonlyMap<string, ChatReference>,
  markdownBySection: ReadonlyMap<string, string>,
): Array<Omit<CitationPoint, "ordinal">> => {
  const seen = new Set<string>();
  const references = referenceIds.flatMap((id) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const reference = referencesById.get(id);
    return reference ? [reference] : [];
  });
  if (references.length === 1) {
    const point = pointFromReferences(references);
    return point ? [point] : [];
  }

  const partitions = new Map<string, ChatReference[]>();
  for (const reference of references) {
    const key = sectionKey(reference.fileId, reference.sectionId);
    const partition = partitions.get(key);
    if (partition) partition.push(reference);
    else partitions.set(key, [reference]);
  }

  const points: Array<Omit<CitationPoint, "ordinal">> = [];
  for (const [key, partition] of partitions) {
    const markdown = markdownBySection.get(key);
    const sorted = [...partition].sort(
      (left, right) =>
        left.evidence.start - right.evidence.start || left.evidence.end - right.evidence.end,
    );
    if (!markdown) {
      for (const reference of sorted) {
        const point = pointFromReferences([reference]);
        if (point) points.push(point);
      }
      continue;
    }

    const mergeable = sorted.map((reference) => validEvidence(reference, markdown));
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1];
      const current = sorted[index];
      if (previous && current && current.evidence.start < previous.evidence.end) {
        mergeable[index - 1] = false;
        mergeable[index] = false;
      }
    }

    let group: ChatReference[] = [];
    const flush = () => {
      if (!group.length) return;
      const first = group[0];
      const last = group.at(-1);
      if (!first || !last) return;
      const evidence =
        group.length === 1
          ? first.evidence
          : {
              start: first.evidence.start,
              end: last.evidence.end,
              text: markdown.slice(first.evidence.start, last.evidence.end),
            };
      const point = pointFromReferences(group, evidence);
      if (point) points.push(point);
      group = [];
    };

    sorted.forEach((reference, index) => {
      if (!mergeable[index]) {
        flush();
        const point = pointFromReferences([reference]);
        if (point) points.push(point);
        return;
      }
      const previous = group.at(-1);
      if (previous && markdown.slice(previous.evidence.end, reference.evidence.start).trim() !== "")
        flush();
      group.push(reference);
    });
    flush();
  }
  return points;
};

export const citationDocumentIds = (message: ChatMessage): string[] => {
  const referencesById = new Map(
    (message.references ?? []).map((reference) => [reference.id, reference]),
  );
  const fileIds = new Set<string>();
  for (const part of message.content) {
    if (part.type !== "claim") continue;
    const validIds = [...new Set(part.referenceIds)].filter((id) => referencesById.has(id));
    if (validIds.length <= 1) continue;
    for (const id of validIds) {
      const reference = referencesById.get(id);
      if (reference) fileIds.add(reference.fileId);
    }
  }
  return [...fileIds];
};

export const deriveCitationPoints = (
  message: ChatMessage,
  files: readonly FileAsset[],
): ChatMessage => {
  if (message.role !== "assistant") return message;
  const referencesById = new Map(
    (message.references ?? []).map((reference) => [reference.id, reference]),
  );
  const markdownBySection = new Map<string, string>();
  for (const file of files)
    for (const section of file.document?.sections ?? [])
      markdownBySection.set(sectionKey(file.id, section.id), section.markdown);

  const ordinals = new Map<string, number>();
  let nextOrdinal = 1;
  const content: MessagePart[] = message.content.map((part) => {
    if (part.type !== "claim") return part;
    const citations = deriveClaimPoints(part.referenceIds, referencesById, markdownBySection).map(
      (point) => {
        let ordinal = ordinals.get(point.key);
        if (!ordinal) {
          ordinal = nextOrdinal++;
          ordinals.set(point.key, ordinal);
        }
        return { ...point, ordinal };
      },
    );
    return { ...part, citations };
  });
  return { ...message, content };
};
