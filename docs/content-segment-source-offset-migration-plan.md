# ContentSegment source offset migration plan

## Status

Approved for implementation. This document is the implementation contract; no application code or
database schema has been changed yet.

## Goal

Adapt `sjtu-knowledge` to the deployed WeKnora `content_segments` contract so parent-expanded
retrieval evidence can be cited and highlighted without weakening exact-source validation.

The application must continue to treat Source Markdown as authoritative, reject unverifiable
ranges, and keep all persisted/browser-facing ranges in JavaScript UTF-16 code-unit coordinates.

## Confirmed upstream contract

A live `knowledge-retrieve` request for `什么是瀑布模型` and a live Markdown artifact request established the new behavior:

- `result.content` is chat-oriented/pruned text and is independent of `content_segments[].text`.
- A parent-expanded result may contain multiple segments; the observed result contained two.
- Each `segment.text` is an unpruned, contiguous source slice.
- `source_start/source_end` are left-closed, right-open Unicode code-point (Go rune) offsets into
  the chunking-input/Markdown artifact text.
- Each observed segment satisfied both:

  ```text
  source_end - source_start == codePointLength(segment.text)
  codePointSlice(artifact, source_start, source_end) == segment.text
  ```

- `concat(content_segments[].text) == result.content` is no longer an application-safe assumption.
  In the observed response, `result.content` was 4,714 runes while the two segment texts totalled
  5,813 runes.

The application will treat these facts as the provider contract. It will not infer source positions
from `result.content`, `result.id`, `sub_chunk_id`, or the chunk-management API.

## Current application mismatch

`apps/web/src/server/chat/retrieval.ts` currently interprets upstream rune offsets as JavaScript string indexes:

```ts
artifact.markdown.slice(segment.source_start, segment.source_end)
```

JavaScript `slice()` indexes UTF-16 code units. The two coordinate systems agree for BMP-only
prefixes but diverge after supplementary-plane characters such as emoji. The same mismatch affects
absolute unit ranges when a segment-relative UTF-16 index is added directly to an upstream rune
offset.

The existing retrieval flow already has the correct trust model:

- citation units come from `segment.text`, not `result.content`;
- each segment is independently exact-validated against the artifact;
- Markdown images are excluded from citation units;
- source ranges are mapped through `SectionMapping` to rendered section ranges;
- failures degrade only the affected segment.

The migration must preserve this behavior and change only the coordinate seam and the obsolete
assumption that segments partition `result.content`.

## Scope

### In scope

- Update SDK and application documentation to describe the new provider contract.
- Convert upstream rune ranges to internal UTF-16 code-unit ranges before any JavaScript slicing or arithmetic.
- Keep citation-unit projection segment-local and deterministic.
- Preserve exact source and rendered slice verification.
- Add regression coverage for parent-expanded segments whose texts do not concatenate to `result.content`.
- Add supplementary-plane Unicode coverage.
- Add a bounded process-local cache for authorized artifact-derived projections.
- Reuse a document already loaded into the active browser workspace state on repeated preview clicks.
- Re-run the real waterfall-model retrieval and chat paths.

### Out of scope

- WeKnora backend implementation changes.
- Chunk-management API HTML escaping; retrieval does not use chunk content for locator calculations.
- Database migrations or rewriting previously persisted messages.
- Fuzzy matching, `indexOf`, HTML decoding, Unicode normalization, or document-wide text-search fallbacks.
- New image citation units.
- Cross-process/distributed caching, persistent precomputed indexes, or a manual preview refresh UI.
- Changing the LLM citation protocol.

## Design decisions

### 1. Convert coordinates once at the artifact seam

Add an internal rune-to-UTF-16 boundary index to `DocumentArtifact` in `apps/web/src/server/documents/catalog.ts`.

Proposed internal interface:

```ts
interface SourceOffsetIndex {
  readonly runeLength: number;
  codeUnitAt(runeOffset: number): number | undefined;
  codeUnitRange(startRune: number, endRune: number): TextRangeWithoutText | undefined;
}
```

Implementation requirements:

- Build the boundary table once per loaded Markdown artifact.
- Use two linear passes and a compact typed array: one pass counts code points, one fills code-unit
  boundaries. Do not allocate `Array.from(markdown)` or copy the document into per-rune strings.
- Accept only safe integer offsets in `[0, runeLength]` and require `end > start` for source ranges.
- Keep this index internal; do not expose it through `DocumentResponse`.

Construction algorithm:

1. Walk code points with `for...of` to count runes without allocating per-rune strings outside the
   iterator protocol.
2. Allocate `new Uint32Array(runeLength + 1)`.
3. Walk the same string again, recording the current UTF-16 cursor before advancing by
   `codePoint.length`; write `markdown.length` as the terminal boundary.

The table is monotonic, contains `0` and `markdown.length`, and maps only valid rune boundaries.
`codeUnitAt()` performs validation before indexing so negative, fractional, unsafe, and out-of-range
values cannot be coerced into typed-array property access. `codeUnitRange()` requires two valid
boundaries with `endRune > startRune`.

This keeps upstream rune semantics localized. All existing `SectionMapping`, persisted
`CitationSpan`, and browser code continue using UTF-16 code-unit offsets.

### 2. Keep segment-relative projection offsets in UTF-16

`projectCitationUnits()` currently derives offsets from JavaScript regexes and `Intl.Segmenter`;
those offsets are UTF-16 code units. Preserve that local coordinate system.

Rename private fields/variables where needed to make the unit explicit, for example:

```ts
relativeCodeUnitStart
relativeCodeUnitEnd
```

Do not convert each citation unit to runes. Once the segment rune start has been converted to an
artifact code-unit start, the exact segment invariant permits direct calculation:

```ts
sourceCodeUnitStart = segmentCodeUnitStart + unit.relativeCodeUnitStart;
sourceCodeUnitEnd = segmentCodeUnitStart + unit.relativeCodeUnitEnd;
```

### 3. Update `locateSegment()`

For each segment:

1. Validate `source_start/source_end` as safe integer rune offsets.
2. Resolve them through the artifact's source offset index.
3. Exact-check:

   ```ts
   artifact.markdown.slice(segmentCodeUnitStart, segmentCodeUnitEnd) === segment.text
   ```

4. Compute each unit's absolute source range from the converted segment start plus its relative UTF-16 range.
5. Preserve the existing exact unit slice check.
6. Pass the resulting UTF-16 source range to `SectionMapping.mapSourceRange()`.
7. Persist source and rendered `TextRange`s in UTF-16 coordinates as today.

Failure classification remains conservative:

- invalid/non-boundary/out-of-range rune values → `invalid_source_range`;
- valid range but non-exact text → `source_text_mismatch`;
- mapping failures retain their current failure kinds.

No fuzzy fallback is added.

### 4. Treat `result.content` and segment evidence as independent

`buildRetrievalContext()` must not require or test that segment texts concatenate to `result.content`.

Keep current responsibilities:

- `segment.text` is the only source for citation-unit projection when segments exist;
- `result.content` remains the raw retrieval snapshot text;
- `result.content` becomes an uncitable generation context only when segments are absent;
- segment order remains provider order;
- units never cross segment boundaries.

This supports multiple parent segments and preserves the current generation protocol without
duplicating `result.content` beside the unit registry.

### 5. Keep source/rendered mapping and frontend contracts unchanged

`apps/web/src/server/documents/catalog.ts` and
`apps/web/src/features/workspace/citationPoints.ts` use JavaScript string indexes for rendered
sections. After ingress conversion, they should continue receiving UTF-16 ranges.

No `CitationSpan`, `SourceReferenceV2`, SSE, or database schema change is required. Existing
references remain readable. `MAPPING_SCHEMA_VERSION` does not change because image rewrite behavior
and persisted rendered-coordinate semantics are unchanged.

### 6. Cache the expensive artifact projection, not authorization

`getDocumentArtifact()` remains the external seam used by preview and retrieval callers. Its
interface continues to guarantee that every call validates the current document/workspace
relationship before returning content. A cache hit must not bypass `requireWorkspaceDocument()`.

Split the current implementation into two steps:

1. authorize the request and obtain the current Knowledge metadata;
2. load or reuse the derived artifact projection for `(workspaceId, documentId)`.

The cached projection contains only the expensive artifact-derived state:

- exact Source Markdown;
- rendered sections and source-to-rendered mappings;
- Composite Artifact Revision;
- rune-to-UTF-16 source offset index;
- the deterministic resident-byte estimate used for cache admission.

Assemble the returned `DocumentArtifact` with the freshly authorized Knowledge metadata so the
document name and authorization result are never taken from cache. The cache key must include both
`workspaceId` and `documentId` because rendered image URLs contain the workspace ID.

Use one module-local, process-local cache with these fixed limits:

- successful entry TTL: 60 seconds from insertion, not extended by reads; expire when
  `now >= insertedAt + 60_000`;
- maximum completed entries: 32;
- maximum estimated resident bytes: 64 MiB;
- replacement: least recently used among unexpired completed entries;
- expiration cleanup: lazy on lookup and admission;
- an entry larger than 64 MiB is returned to its caller but not admitted;
- admission evicts least-recently-used entries until both completed-entry limits hold.

Reads of a live completed entry update its LRU position but not its expiry. In-flight entries do not
count toward completed-entry or byte limits and have no TTL of their own; the existing upstream
request timeout bounds their lifetime. Cache admission replaces any older completed value for the
same key and updates the tracked byte total atomically before eviction decisions are exposed to the
next synchronous lookup.

The byte budget is a deterministic admission estimate, not a claim about exact V8 heap usage. Use
one estimator owned by the artifact builder. It must include every logically retained UTF-16 string
(Source Markdown, section source slices retained by mapping closures, rendered section strings,
rewrite replacements and revision strings), `Uint32Array.byteLength`, and explicit fixed
per-section/mapping/rewrite-edit overheads. Tests assert decisions against this estimator rather
than runtime heap measurements; shared backing stores or engine string interning do not change
admission behavior.

Keep in-flight coalescing separate from completed-value caching:

- concurrent authorized callers for the same key share one artifact build;
- the shared build does not receive any caller's `AbortSignal`;
- each caller may stop awaiting the shared build when its own signal aborts;
- settlement always removes the in-flight entry;
- rejection is never inserted into the completed cache;
- a later call retries after failure.

Implement caller cancellation with a listener that is removed on shared-promise settlement or
caller abort. Reject the aborted caller with the repository's existing abort reason/shape; do not
translate cancellation into `artifact_load_failed` when `locateSegment()` already observes the
request signal and rethrows.

Do not add per-request cache logs. Cache behavior is verified through the module interface with a
controllable clock and loader in focused tests.

This is intentionally a process-local optimization. Multiple application instances do not share
entries, and correctness must not depend on a hit.

### 7. Reuse loaded previews in the browser session

`createWorkspaceController.loadDocument()` currently coalesces only in-flight requests. Add an
early success path when the selected `FileAsset` already has `document`; repeated preview clicks
must not issue another HTTP request, re-run server authorization, or deserialize the same sections.

Keep the existing in-flight request map for the first load. Uploads create new document IDs,
workspace switches replace the active catalog, and deletion removes the file state, so no new
client invalidation interface is required. Do not add a refresh button in this change.

## File-level change plan

### `packages/weknora-sdk/src/search.ts`

- Update `ContentSegment` documentation:
  - text is an exact contiguous source slice;
  - offsets are Unicode code-point/rune offsets;
  - `result.content` may be a pruned chat projection and need not equal concatenated segment texts.
- Keep the wire type unchanged.

### `packages/weknora-sdk/src/search.test.ts`

- Add/adjust a pass-through fixture where:
  - parent segment text contains unpruned Markdown;
  - `result.content` is shorter;
  - segment text concatenation differs from content;
  - the SDK preserves all fields without normalization.

### `apps/web/src/server/documents/catalog.ts`

- Add the internal source offset index to `DocumentArtifact`.
- Build it from the exact Markdown artifact returned by WeKnora using two linear passes and a
  `Uint32Array` with one entry per rune boundary.
- Reject construction rather than truncate if a JavaScript string index cannot be represented by
  `Uint32`; ordinary application documents are far below this guard.
- Separate per-call authorization from artifact download and deterministic projection.
- Add the module-local in-flight registry and completed TTL/LRU cache described above.
- Keep the cache interface private; callers continue using `getDocumentArtifact()` and
  `getDocument()`.
- Do not alter section splitting, image rewriting, public document output, or mapping schema
  version.

### `apps/web/src/server/server.test.ts`

- Cover rune boundary lookup for BMP, emoji, and a supplementary-plane CJK character.
- Prove completed cache hits skip artifact downloads/projection but do not skip Knowledge and
  workspace membership checks.
- Use fake time and injected/private test seams to cover 60-second expiry, LRU recency, 32-entry
  admission, 64 MiB admission, and oversized non-admission deterministically.
- Prove concurrent calls coalesce one shared build, one caller abort does not cancel it for another,
  and a rejected build is removed so the next call retries.
- Assert cached projections remain isolated by workspace ID because rendered image URLs are
  workspace-specific.

### `apps/web/src/server/chat/retrieval.ts`

- Make projected-unit relative offset units explicit.
- Convert segment rune bounds through `DocumentArtifact` before exact slicing.
- Use converted UTF-16 segment start for absolute unit ranges.
- Preserve provider segment order, image exclusion, exact checks, fingerprint inputs, membership
  grouping, snapshots, and degradation behavior.
- Do not introduce any `result.content`/segment concatenation assertion.

### `apps/web/src/server/chat/retrieval.v2.test.ts`

Add red-capable regressions before implementation:

1. **Parent projection divergence**
   - `result.content` is pruned text;
   - one or more `parent_text` segments contain exact unpruned artifact slices, including Markdown
     images and extra blank lines;
   - segment texts do not concatenate to `result.content`;
   - textual units around images are located and images are not emitted as units.

2. **Multiple parent segments**
   - preserve provider order;
   - locate units independently in each segment;
   - do not join sentences across the boundary.

3. **Supplementary-plane prefix**
   - artifact contains emoji before a segment;
   - upstream rune bounds identify the exact segment;
   - persisted source/rendered UTF-16 ranges exact-slice the expected text.

4. **Supplementary-plane character inside a segment**
   - unit-relative `Intl.Segmenter`/regex offsets remain correct;
   - a unit after the emoji maps to the correct absolute UTF-16 range.

5. **Supplementary-plane CJK prefix**
   - artifact contains a non-emoji supplementary-plane CJK code point before evidence;
   - rune bounds locate the evidence and persisted UTF-16 ranges exact-slice it;
   - the implementation cannot pass by special-casing emoji.

6. **Invalid provider ranges**
   - negative, reversed, non-integer, and beyond-rune-length bounds degrade as `invalid_source_range`;
   - exact-range text mismatch degrades as `source_text_mismatch`.

### `apps/web/src/server/logging.integration.test.ts`

- Add or adapt a retrieval fixture with rune offsets and an emoji prefix.
- Verify located-unit counts and ensure no source text leaks into logs.

### `apps/web/src/features/workspace/createWorkspaceController.ts`

- Return `Promise.resolve(true)` from `loadDocument()` when the active file already contains a
  loaded `document`.
- Preserve first-load status transitions, request coalescing, citation regrouping, workspace switch
  guards, and failure behavior.

### `apps/web/src/features/workspace/createWorkspaceController.test.ts`

- Select one persisted file, wait for its first document load, select another file, then select the
  first file again and assert its document endpoint was called exactly once.
- Keep an explicit concurrent-load assertion so completed-value reuse does not replace the existing
  in-flight request map.

### `docs/reference-highlight-spec.md`

Update the application specification to match the deployed provider:

- Remove statements that `content_segments` partition `result.content`.
- State that `segment.text` is exact source evidence while `result.content` may be a pruned chat projection.
- Change FR-18 from UTF-16 provider offsets to upstream rune offsets converted at ingress.
- Change FR-19 to exact source validation after deterministic rune→UTF-16 conversion.
- Clarify that persisted Source and Rendered ranges remain UTF-16 code-unit ranges for JavaScript consumers.
- Update FR-20 to distinguish segment-relative UTF-16 projection offsets from upstream absolute rune offsets.
- Replace the old sampling note with the confirmed live parent-expanded sample.
- Add acceptance cases for divergent parent content and supplementary-plane characters.

## State and request flows

### Offset conversion

```mermaid
flowchart LR
  W[WeKnora segment rune range] --> I[SourceOffsetIndex]
  I --> U[UTF-16 segment range]
  U --> E[Exact source slice gate]
  E --> P[Add segment-relative UTF-16 unit range]
  P --> M[SectionMapping]
  M --> R[Persist UTF-16 source and rendered spans]
```

Only `SourceOffsetIndex` knows both coordinate systems. Retrieval callers receive converted
boundaries and never scan the document or guess a coordinate system.

### Authorized artifact load

```mermaid
sequenceDiagram
  participant Caller
  participant Catalog
  participant WeKnora
  participant Cache
  Caller->>Catalog: getDocumentArtifact(documentId, service, signal)
  Catalog->>WeKnora: authorize Knowledge and workspace membership
  WeKnora-->>Catalog: fresh Knowledge metadata
  Catalog->>Cache: lookup(workspaceId, documentId)
  alt completed cache hit
    Cache-->>Catalog: derived projection
  else in-flight build
    Cache-->>Catalog: shared build promise
  else miss
    Catalog->>WeKnora: get markdown and image_manifest artifacts
    Catalog->>Cache: build and conditionally admit projection
  end
  Catalog-->>Caller: freshly named, authorized DocumentArtifact
```

An aborted caller stops waiting; it does not abort the shared miss build. This may finish work after
all original callers disconnect, bounded by the upstream client's existing timeout and cache
limits.

## Implementation order

1. Add red-capable locator tests for rune/UTF-16 divergence and invalid ranges.
2. Implement and test the artifact source offset index.
3. Migrate `locateSegment()` and make local offset names explicit.
4. Add the authorized artifact cache and its deterministic cache tests.
5. Add completed-document reuse to the workspace controller and verify repeated preview selection.
6. Update SDK comments/fixtures and the application reference specification.
7. Run focused tests and type checking.
8. Re-run the live retrieval and end-to-end chat smoke checks.
9. Run repository-wide verification.

## Verification

From the repository root:

```sh
pnpm --filter @sjtu-knowledge/web exec vitest run \
  src/server/server.test.ts \
  src/server/chat/retrieval.v2.test.ts \
  src/server/logging.integration.test.ts \
  src/features/workspace/createWorkspaceController.test.ts
pnpm --filter @sjtu-knowledge/weknora-sdk test
pnpm --filter @sjtu-knowledge/web run typecheck
```

Then run the live deterministic retrieval smoke:

- call `knowledge-retrieve` for `什么是瀑布模型`;
- assert each returned parent segment exact-matches the Markdown artifact under rune slicing;
- pass the response through `buildRetrievalContext()`;
- assert the segment containing the waterfall definition produces at least one citation unit with a
  non-empty exact span;
- assert the result is absent from `uncitableContexts` because source-backed segments were adopted,
  with no locator failure for their exact ranges.

Run the end-to-end application smoke:

- ask `什么是瀑布模型` in a fresh turn;
- confirm retrieval snapshots are persisted;
- confirm the assistant response contains at least one V2 reference when the model cites the supplied waterfall unit;
- open the citation and confirm the highlighted rendered section exactly matches the stored rendered range.

Finally:

```sh
just fix
just verify
```

## Acceptance criteria

- The live waterfall parent segments no longer fail with `source_text_mismatch`.
- The waterfall definition is present in the citable unit registry with a verified source and rendered span.
- Parent-expanded responses remain valid when `segment.text` concatenation differs from `result.content`.
- Multiple parent segments remain independent and ordered.
- Emoji before a segment, emoji inside a segment, and supplementary-plane CJK characters do not
  shift source or rendered highlights.
- Negative, reversed, non-integer, beyond-rune-length, and stale provider ranges retain their
  specified segment-local failures without fuzzy recovery.
- Every artifact request still executes current workspace/document authorization, including a
  completed cache hit.
- Concurrent cache misses perform one shared artifact build; caller cancellation is isolated; a
  failed build is retryable.
- Completed cache entries obey the 60-second TTL, 32-entry limit, 64 MiB estimated budget, and LRU
  replacement; an oversized entry is returned but not retained.
- Re-selecting an already loaded preview performs no second document HTTP request.
- Existing ASCII/BMP citation, image rewrite, citation persistence, replay, and frontend highlight
  tests remain green.
- No database migration, frontend wire-contract change, mapping schema bump, refresh UI, or new
  image citation unit is introduced.

## Risks and mitigations

- **Large artifact index memory:** use a compact typed boundary array and enforce both entry-count
  and deterministic estimated-byte limits; oversized projections are not cached.
- **Stale authorization:** authorize every call before consulting cached artifact-derived state.
- **Stale process-local content:** keep completed entries to a non-sliding 60-second TTL; correctness
  never depends on a hit, and this application has no in-place document editing path.
- **Aborted shared work:** decouple the build from caller signals and bound retained results through
  TTL/LRU admission; callers still stop awaiting immediately.
- **Coordinate ambiguity returning later:** encode `rune` in SDK/provider comments and explicit
  `codeUnit` names in private application fields.
- **Accidentally trusting pruned content:** tests must use a response where `result.content` and
  segment texts differ.
- **Silent fuzzy relocation:** retain exact source and rendered slice gates; no search fallback.
- **Old references:** preserve persisted UTF-16 semantics and revision structure so previously valid
  references continue to load.
