import type { ArtifactRevision, CitationSpan } from "@/shared/contracts";
import type {
  ChatMessage,
  ChatReference,
  CitationPoint,
  FileAsset,
  FileDocument,
  MessagePart,
} from "./model";

const revisionKey = (revision: ArtifactRevision): string =>
  JSON.stringify([
    revision.markdownSha256,
    revision.imageManifestSha256,
    revision.mappingSchemaVersion,
  ]);

const citationKey = (
  claimIndex: number,
  referenceIds: readonly string[],
  span?: CitationSpan,
): string =>
  JSON.stringify([
    claimIndex,
    referenceIds,
    span
      ? [
          span.documentId,
          span.sectionId,
          span.parseAttempt,
          revisionKey(span.revision),
          span.rendered.start,
          span.rendered.end,
        ]
      : null,
  ]);

const sameRevision = (left: ArtifactRevision, right: ArtifactRevision): boolean =>
  left.markdownSha256 === right.markdownSha256 &&
  left.imageManifestSha256 === right.imageManifestSha256 &&
  left.mappingSchemaVersion === right.mappingSchemaVersion;

const spanOrder = (left: CitationSpan, right: CitationSpan): number =>
  left.documentId.localeCompare(right.documentId) ||
  left.sectionId.localeCompare(right.sectionId) ||
  revisionKey(left.revision).localeCompare(revisionKey(right.revision)) ||
  left.rendered.start - right.rendered.start ||
  left.rendered.end - right.rendered.end;

const mergeableGapOnly = (value: string): boolean =>
  /^[\p{White_Space}\p{P}]*$/u.test(value) && !/[+\-*/=>|#]/u.test(value);

interface SpanCandidate {
  reference: ChatReference;
  span: CitationSpan;
  referenceOrder: number;
}

export interface ResolvedCitationSpan {
  status: "valid";
  span: CitationSpan;
  target: "current" | "historical";
  attempt: number;
  revisionDrift: boolean;
  document: FileDocument;
  sectionMarkdown: string;
}

export interface CitationSpanLocations {
  valid: CitationSpan[];
  invalid: CitationSpan[];
  unavailable: CitationSpan[];
  resolved: ResolvedCitationSpan[];
  schemaMismatch: CitationSpan[];
}

type LocatedSpan =
  | ResolvedCitationSpan
  | { status: "invalid"; schemaMismatch: boolean }
  | { status: "unavailable"; schemaMismatch: false };

const tryLocate = (
  span: CitationSpan,
  document: FileDocument,
  target: ResolvedCitationSpan["target"],
): LocatedSpan => {
  if (span.revision.mappingSchemaVersion !== document.revision.mappingSchemaVersion)
    return { status: "invalid", schemaMismatch: true };
  const section = document.sections.find((candidate) => candidate.id === span.sectionId);
  const range = span.rendered;
  if (
    !section ||
    range.start < 0 ||
    range.end < range.start ||
    range.end > section.markdown.length ||
    section.markdown.slice(range.start, range.end) !== range.text
  )
    return { status: "invalid", schemaMismatch: false };
  return {
    status: "valid",
    span,
    target,
    attempt: document.parseAttempt,
    revisionDrift: !sameRevision(span.revision, document.revision),
    document,
    sectionMarkdown: section.markdown,
  };
};

const fileForDocument = (files: readonly FileAsset[], documentId: string): FileAsset | undefined =>
  files.find((file) => file.backendDocumentId === documentId || file.id === documentId);

const locateSpan = (span: CitationSpan, files: readonly FileAsset[]): LocatedSpan => {
  const file = fileForDocument(files, span.documentId);
  if (!file?.document) return { status: "unavailable", schemaMismatch: false };
  const current = tryLocate(span, file.document, "current");
  if (current.status === "valid" || current.schemaMismatch) return current;
  const original = file.historicalDocuments?.[span.parseAttempt];
  return original?.parseAttempt === span.parseAttempt
    ? tryLocate(span, original, "historical")
    : current;
};

const uniqueReferences = (candidates: readonly SpanCandidate[]): ChatReference[] => {
  const byId = new Map<string, ChatReference>();
  for (const candidate of [...candidates].sort(
    (left, right) => left.referenceOrder - right.referenceOrder,
  )) {
    if (!byId.has(candidate.reference.id)) byId.set(candidate.reference.id, candidate.reference);
  }
  return [...byId.values()];
};

const pointFromCandidates = (
  claimIndex: number,
  candidates: readonly SpanCandidate[],
  sectionMarkdown: string,
): Omit<CitationPoint, "ordinal"> => {
  const references = uniqueReferences(candidates);
  const first = candidates[0];
  if (!first) throw new Error("Citation point requires at least one span");
  const start = first.span.rendered.start;
  const end = Math.max(...candidates.map((candidate) => candidate.span.rendered.end));
  const text = sectionMarkdown.slice(start, end);
  const mergedSpan: CitationSpan = {
    ...first.span,
    source:
      candidates.length === 1
        ? first.span.source
        : {
            start: Math.min(...candidates.map((candidate) => candidate.span.source.start)),
            end: Math.max(...candidates.map((candidate) => candidate.span.source.end)),
            text: candidates.map((candidate) => candidate.span.source.text).join(""),
          },
    rendered: { start, end, text },
  };
  const referenceIds = references.map((reference) => reference.id);
  return {
    key: citationKey(claimIndex, referenceIds, mergedSpan),
    referenceIds,
    snapshot: { text, raw: references.map((reference) => reference.snapshot.raw).join("\n") },
    spans: [mergedSpan],
    sectionId: mergedSpan.sectionId,
    evidence: mergedSpan.rendered,
  };
};

const fallbackPoint = (
  claimIndex: number,
  reference: ChatReference,
  span?: CitationSpan,
): Omit<CitationPoint, "ordinal"> => ({
  key: citationKey(claimIndex, [reference.id], span),
  referenceIds: [reference.id],
  snapshot: reference.snapshot,
  spans: span ? [span] : [],
  ...(reference.legacyLocation ? { legacyLocation: reference.legacyLocation } : {}),
  ...(span
    ? { sectionId: span.sectionId, evidence: span.rendered }
    : reference.legacyLocation
      ? {
          sectionId: reference.legacyLocation.sectionId,
          evidence: reference.legacyLocation.rendered,
        }
      : {}),
});

const deriveClaimPoints = (
  claimIndex: number,
  referenceIds: readonly string[],
  referencesById: ReadonlyMap<string, ChatReference>,
  files: readonly FileAsset[],
): Array<Omit<CitationPoint, "ordinal">> => {
  const seen = new Set<string>();
  const references = referenceIds.flatMap((id) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const reference = referencesById.get(id);
    return reference ? [reference] : [];
  });
  const candidates = references.flatMap((reference, referenceOrder) =>
    reference.spans.map((span) => ({ reference, span, referenceOrder })),
  );
  const locations = new Map(
    candidates.map((candidate) => [candidate.span, locateSpan(candidate.span, files)]),
  );

  const groups: SpanCandidate[][] = [];
  for (const candidate of candidates
    .filter((item) => locations.get(item.span)?.status === "valid")
    .sort((left, right) => spanOrder(left.span, right.span))) {
    const location = locations.get(candidate.span);
    if (location?.status !== "valid") continue;
    const group = groups.at(-1);
    const previous = group?.at(-1);
    const previousLocation = previous ? locations.get(previous.span) : undefined;
    const gap = previous
      ? location.sectionMarkdown.slice(previous.span.rendered.end, candidate.span.rendered.start)
      : undefined;
    if (
      group &&
      previous &&
      previousLocation?.status === "valid" &&
      previous.span.documentId === candidate.span.documentId &&
      previous.span.sectionId === candidate.span.sectionId &&
      previous.span.parseAttempt === candidate.span.parseAttempt &&
      sameRevision(previous.span.revision, candidate.span.revision) &&
      previousLocation.target === location.target &&
      previousLocation.attempt === location.attempt &&
      (candidate.span.rendered.start <= previous.span.rendered.end || mergeableGapOnly(gap ?? "x"))
    ) {
      group.push(candidate);
    } else {
      groups.push([candidate]);
    }
  }

  const locatedPoints = groups.flatMap((group) => {
    const first = group[0];
    const location = first ? locations.get(first.span) : undefined;
    return location?.status === "valid"
      ? [pointFromCandidates(claimIndex, group, location.sectionMarkdown)]
      : [];
  });
  const fallbackPoints = references.flatMap((reference) => {
    if (reference.legacyLocation || reference.spans.length === 0)
      return [fallbackPoint(claimIndex, reference)];
    return reference.spans.flatMap((span) =>
      locations.get(span)?.status === "valid" ? [] : [fallbackPoint(claimIndex, reference, span)],
    );
  });
  return [...locatedPoints, ...fallbackPoints].sort((left, right) => {
    const leftSpan = left.spans[0];
    const rightSpan = right.spans[0];
    if (!leftSpan) return rightSpan ? 1 : 0;
    if (!rightSpan) return -1;
    return spanOrder(leftSpan, rightSpan);
  });
};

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
): CitationSpanLocations => {
  const valid: CitationSpan[] = [];
  const invalid: CitationSpan[] = [];
  const unavailable: CitationSpan[] = [];
  const resolved: ResolvedCitationSpan[] = [];
  const schemaMismatch: CitationSpan[] = [];
  for (const span of citation.spans) {
    const location = locateSpan(span, files);
    if (location.status === "valid") {
      valid.push(span);
      resolved.push(location);
    } else if (location.status === "invalid") {
      invalid.push(span);
      if (location.schemaMismatch) schemaMismatch.push(span);
    } else unavailable.push(span);
  }
  return { valid, invalid, unavailable, resolved, schemaMismatch };
};

export const deriveCitationPoints = (
  message: ChatMessage,
  files: readonly FileAsset[],
): ChatMessage => {
  if (message.role !== "assistant") return message;
  const referencesById = new Map(
    (message.references ?? []).map((reference) => [reference.id, reference]),
  );
  let nextOrdinal = 1;
  const content: MessagePart[] = message.content.map((part, claimIndex) => {
    if (part.type !== "claim") return part;
    const citations = deriveClaimPoints(claimIndex, part.referenceIds, referencesById, files).map(
      (point) => {
        const ordinal = nextOrdinal++;
        const documentId = point.spans[0]?.documentId ?? point.legacyLocation?.documentId;
        const file = documentId ? fileForDocument(files, documentId) : undefined;
        return { ...point, ordinal, ...(file ? { fileId: file.id } : {}) };
      },
    );
    return { ...part, citations };
  });
  return { ...message, content };
};
