import type { ArtifactRevision, CitationSpan } from "@/shared/contracts";
import type { ChatMessage, ChatReference, CitationPoint, FileAsset, MessagePart } from "./model";

const citationKey = (referenceIds: readonly string[]): string => JSON.stringify(referenceIds);

const sameRevision = (left: ArtifactRevision, right: ArtifactRevision): boolean =>
  left.markdownSha256 === right.markdownSha256 &&
  left.imageManifestSha256 === right.imageManifestSha256 &&
  left.mappingSchemaVersion === right.mappingSchemaVersion;

const spanOrder = (left: CitationSpan, right: CitationSpan): number =>
  left.documentId.localeCompare(right.documentId) ||
  left.sectionId.localeCompare(right.sectionId) ||
  left.rendered.start - right.rendered.start ||
  left.rendered.end - right.rendered.end;

const pointFromReferences = (
  references: readonly ChatReference[],
): Omit<CitationPoint, "ordinal"> | undefined => {
  const first = references[0];
  if (!first) return undefined;
  const referenceIds = references.map((reference) => reference.id);
  const spans = references.flatMap((reference) => reference.spans).sort(spanOrder);
  const legacyLocation = references.length === 1 ? first.legacyLocation : undefined;
  const firstLocation = spans[0];
  return {
    key: citationKey(referenceIds),
    referenceIds,
    snapshot: {
      text: references.map((reference) => reference.snapshot.text).join("\n"),
      raw: references.map((reference) => reference.snapshot.raw).join("\n"),
    },
    spans,
    ...(legacyLocation ? { legacyLocation } : {}),
    ...(firstLocation
      ? {
          sectionId: firstLocation.sectionId,
          evidence: firstLocation.rendered,
        }
      : legacyLocation
        ? {
            sectionId: legacyLocation.sectionId,
            evidence: legacyLocation.rendered,
          }
        : {}),
  };
};

const deriveClaimPoints = (
  referenceIds: readonly string[],
  referencesById: ReadonlyMap<string, ChatReference>,
): Array<Omit<CitationPoint, "ordinal">> => {
  const seen = new Set<string>();
  return referenceIds.flatMap((id) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const reference = referencesById.get(id);
    if (!reference) return [];
    const point = pointFromReferences([reference]);
    return point ? [point] : [];
  });
};

const fileForDocument = (files: readonly FileAsset[], documentId: string): FileAsset | undefined =>
  files.find((file) => file.backendDocumentId === documentId || file.id === documentId);

export const citationDocumentIds = (message: ChatMessage): string[] => {
  const referencesById = new Map(
    (message.references ?? []).map((reference) => [reference.id, reference]),
  );
  const documentIds = new Set<string>();
  for (const part of message.content) {
    if (part.type !== "claim") continue;
    for (const id of new Set(part.referenceIds)) {
      const reference = referencesById.get(id);
      if (!reference) continue;
      for (const span of reference.spans) documentIds.add(span.documentId);
      if (reference.legacyLocation) documentIds.add(reference.legacyLocation.documentId);
    }
  }
  return [...documentIds];
};

export const locateCitationSpans = (
  citation: CitationPoint,
  files: readonly FileAsset[],
): { valid: CitationSpan[]; invalid: CitationSpan[]; unavailable: CitationSpan[] } => {
  const valid: CitationSpan[] = [];
  const invalid: CitationSpan[] = [];
  const unavailable: CitationSpan[] = [];
  for (const span of citation.spans) {
    const file = fileForDocument(files, span.documentId);
    if (!file?.document) {
      unavailable.push(span);
      continue;
    }
    const section = file.document.sections.find((candidate) => candidate.id === span.sectionId);
    const range = span.rendered;
    if (
      !sameRevision(span.revision, file.document.revision) ||
      !section ||
      range.start < 0 ||
      range.end < range.start ||
      range.end > section.markdown.length ||
      section.markdown.slice(range.start, range.end) !== range.text
    ) {
      invalid.push(span);
      continue;
    }
    valid.push(span);
  }
  return { valid, invalid, unavailable };
};

export const deriveCitationPoints = (
  message: ChatMessage,
  files: readonly FileAsset[],
): ChatMessage => {
  if (message.role !== "assistant") return message;
  const referencesById = new Map(
    (message.references ?? []).map((reference) => [reference.id, reference]),
  );
  const ordinals = new Map<string, number>();
  let nextOrdinal = 1;
  const content: MessagePart[] = message.content.map((part) => {
    if (part.type !== "claim") return part;
    const citations = deriveClaimPoints(part.referenceIds, referencesById).map((point) => {
      let ordinal = ordinals.get(point.key);
      if (!ordinal) {
        ordinal = nextOrdinal++;
        ordinals.set(point.key, ordinal);
      }
      const documentId = point.spans[0]?.documentId ?? point.legacyLocation?.documentId;
      const file = documentId ? fileForDocument(files, documentId) : undefined;
      return { ...point, ordinal, ...(file ? { fileId: file.id } : {}) };
    });
    return { ...part, citations };
  });
  return { ...message, content };
};
