# 检索 Chunk 图片路径重写与可引用范围映射规格

**Author:** Codex
**Date:** 2026-07-23
**Status:** Approved
**Reviewers:** 项目维护者
**Approval:** 2026-07-23；实现前置条件已满足
**Applies to:** `apps/web`
**Related specs:** [`reference-highlight-spec.md`](./reference-highlight-spec.md)、[`backend-logging-spec.md`](../platform/backend-logging-spec.md)

## Context

WeKnora 的 Markdown artifact 使用解析阶段生成的图片地址，例如
`local://<workspace>/exports/<file>`。`apps/web` 向浏览器返回文档前，会根据
`image_manifest` 将这些图片表达式重写为同源 `/api/documents/:id/images` 地址，或删除无法安全提供的图片。重写可能改变 Markdown 长度，因此检索 Chunk 的原始 artifact 偏移不能直接作为展示章节中的引用偏移。

当前实现只要检索 Chunk 与任意图片重写范围相交，就拒绝整个 Chunk。对于完整包含图片表达式且同时包含相关正文的 Chunk，这会将仍可精确验证、分句和高亮的正文一并丢弃。本次已观测到查询“什么是瀑布模型”召回相关正文后，因为 Chunk `[438, 808)` 完整包含图片表达式 `[438, 545)` 而产生 `rendered_range_mapping_failed`，最终 `resolved_chunk_count = 0`。这是证据解析造成的预期外 retrieval miss，而不是上游未召回相关内容。

本规格要求检索证据与文档展示复用同一次 artifact 图片重写语义：当 Chunk 完整包含受影响的图片表达式时，将该表达式以相同结果重写并使用重写后的 Chunk；只有 Chunk 边界切入图片表达式内部时才拒绝映射。最终证据句仍必须精确对应展示章节 Markdown，不能为提高召回率而降低引用真实性。

## 2. Terminology

- **Source Markdown**：WeKnora `markdown` artifact 的原始 `content`。
- **Rendered Section Markdown**：应用完成图片重写后，通过文档 API 返回并由前端渲染的章节 Markdown。
- **Rewrite Edit**：一个半开源区间 `[sourceStart, sourceEnd)` 及其替换文本 `replacement`。替换文本可以是同源图片 URL，也可以是空字符串。
- **Contained Edit**：Rewrite Edit 的完整源区间均位于 Chunk 的 `[start_at, end_at)` 内。
- **Boundary-cut Edit**：Chunk 与 Rewrite Edit 相交，但 Chunk 未完整包含该 Edit，即 Chunk 起点或终点落在图片表达式内部。
- **Rewritten Chunk**：对通过原文校验的 Chunk 应用其完整包含的 Rewrite Edit 后得到的文本。
- **Citable Chunk**：文本和范围均精确对应 Rendered Section Markdown 的检索 Chunk。

## Functional Requirements

### 3.1 Canonical rewrite plan

- FR-1: 文档章节生成与检索 Chunk 的可引用范围解析 **MUST** 使用同一个、由 Source Markdown 和 `image_manifest` 派生的有序 Rewrite Edit 集合；检索路径不得独立重新解析 manifest 并生成另一套替换结果。
- FR-2: 每个 Rewrite Edit **MUST** 使用 Source Markdown 的绝对 UTF-16 半开偏移，并包含最终 `replacement`；合法映射图片的 replacement 为现有同源图片 API Markdown，未映射、不安全、冲突或不可用图片的 replacement 为空字符串。
- FR-3: 同一章节的 Rewrite Edit **MUST** 按源位置递增、互不重叠，并且应用全部 Edit 后的结果必须与 Rendered Section Markdown 完全相同。

### 3.2 Retrieved result adoption and optional citation mapping

- FR-4: 系统 **MUST** 按 `search.knowledge()` 返回顺序采用每个结果的 `content` 作为生成上下文；`matched_content` 不替代正文。不得因源范围、章节、图片边界或引用映射失败而拒绝该结果。
- FR-5: 系统 **MUST** 为每个 Search Result 调用 `knowledge.getChunk(result.id)`；canonical Chunk 的 `content/start_at/end_at` 是引用映射的唯一权威来源，Search Result 文本只用于生成上下文。
- FR-6: Workspace 检索范围 **MUST** 通过发送给 `search.knowledge()` 的 Knowledge 白名单约束；若上游返回无法通过白名单或 canonical Chunk 归属校验的结果，该结果文本仍可作为不带引用的检索上下文，但不得加载跨 Workspace artifact 或成为可引用证据。
- FR-7: 系统 **SHOULD** 尝试将 adopted result 映射为 Citable Chunk；映射前必须保持严格范围和原文校验，不得通过 HTML 解码、Unicode 归一化、模糊搜索或相似度匹配制造引用。
- FR-8: 当结果完整包含一个或多个 Rewrite Edit 时，系统 **MUST** 按文档章节相同的顺序和 replacement 重写其可引用文本，并调整 Rendered Section Markdown 半开范围。
- FR-9: 当结果边界切入 Rewrite Edit、跨章节、无有效源区间、源文本不一致或文档 artifact 不可用时，系统 **MUST** 保留该结果作为 uncitable retrieved context；仅放弃其 Citation 映射。
- FR-10: 成功产生的 Citable Chunk **MUST** 满足 `section.markdown.slice(mapped.start, mapped.end) === mapped.text`。
- FR-11: 一个结果的 Citation 映射失败 **MUST NOT** 影响任何结果的采用、顺序或生成上下文文本。

### 3.3 Generation context and evidence sentence extraction

- FR-12: 生成请求 **MUST** 包含所有 adopted retrieved chunks；只有具有精确 Citable Chunk 的结果才可进一步产生带 SourceReference 的 Evidence Sentence。
- FR-13: 证据分句 **MUST** 基于重写后的 Citable Chunk，并以 Rendered Section Markdown 的坐标计算 `EvidenceSentence.start/end`。
- FR-14: 在现有分句器的候选行片段完成首尾空白裁剪后，若整个片段恰好是 canonical image matcher 可识别的一个 Markdown 图片表达式，该片段 **MUST NOT** 生成文本证据句；混合图片与普通文本的片段仍按现有分句规则处理。
- FR-15: 每个产出的 Evidence Sentence **MUST** 满足 `section.markdown.slice(sentence.start, sentence.end) === sentence.text`，且不得包含未重写的 artifact 图片地址。
- FR-16: 图片 replacement 为空字符串时，系统 **MUST** 允许 Citable Chunk 的映射范围收缩；空文本 Citable Chunk 不生成 Evidence Sentence，但对应 Search Result 仍保留其 `content` 作为生成上下文。

### 3.4 Diagnostics

- FR-17: 每个 `search.knowledge()` 结果 **MUST** 计入 `resolved_chunk_count`；`rejected_chunk_count` 必须为 `0`，且 `resolved_chunk_count === result_count`。
- FR-18: Citation 映射失败 **MUST** 使用独立的 `citation_resolution_counts` 与 `uncitable_chunk_count` 聚合，不得标记为 retrieval rejection。
- FR-19: 本功能 **MUST NOT** 在 `info` 或 `warn` 日志中记录原始或重写后的 Chunk、图片地址、文档正文或 replacement。
## Non-Functional Requirements

- **NFR-SEC-1:** 图片 URL 重写 **MUST** 继续使用现有 manifest 安全校验和同源图片 API；本功能不得令任意上游 URL、文件系统路径或未授权 Workspace 图片可被浏览器访问。
- **NFR-SEC-2:** Workspace Knowledge 白名单、Knowledge 所有权和 artifact 所有权校验 **MUST** 在 Chunk 成为证据前保持生效。
- **NFR-REL-1:** 不得以模糊搜索、HTML 解码、Unicode 归一化或相似度匹配替代 FR-4、FR-7 和 FR-14 的精确相等校验。
- **NFR-PERF-1:** 对单个章节建立 Rewrite Edit 的时间和空间复杂度 **MUST** 为 $O(S + E)$，其中 $S$ 是章节字符数、$E$ 是图片 Edit 数；不得为每个检索 Chunk 重新扫描整个 manifest。
- **NFR-PERF-2:** 映射单个 Chunk 的处理 **SHOULD** 与其相交或位于其前方的 Edit 数线性相关；除每个 Search Result 必需的一次 `knowledge.getChunk()` 外，不得增加 WeKnora 请求、artifact 下载或数据库查询。
- **NFR-COMP-1:** `SearchResult`、`Chunk`、`CitableChunk`、`EvidenceSentence`、`SourceReference`、SSE 事件和数据库表的对外形状 **MUST NOT** 改变。
- **NFR-COMP-2:** 不包含图片 Rewrite Edit 的现有引用结果、排序、Sentence ID 和精确偏移 **MUST** 保持不变。
- **NFR-TEST-1:** 测试 **MUST** 使用确定性的内存 artifact、manifest 和 Chunk，不得依赖真实 WeKnora、网络图片或本地文件系统图片。

## Acceptance Criteria

### AC-1: 完整包含单张图片时重写并保留 (FR-1, FR-2, FR-4, FR-6, FR-7, FR-12, FR-14, FR-16)

**Given** Source Markdown 中一个 Chunk 完整包含可映射图片表达式，图片后有正文，且 Chunk 文本与源切片完全一致
**When** 系统解析该检索结果
**Then** 图片表达式使用文档章节相同的同源 URL replacement 进行重写
**And** Chunk 被计为 resolved
**And** 映射后的 `text/start/end` 与 Rendered Section Markdown 的对应切片完全相等
**And** 图片后的正文能产生具有渲染坐标的 Evidence Sentence。

### AC-2: 完整包含多张图片时按顺序重写 (FR-1, FR-3, FR-6, FR-7)

**Given** 一个 Chunk 完整包含两张或更多 replacement 长度不同的图片表达式
**When** 系统映射该 Chunk
**Then** 所有 contained Edit 按源位置恰好应用一次
**And** mapped start 计入 Chunk 之前 Edit 的累计长度差
**And** mapped end 同时计入 Chunk 之前及内部 Edit 的累计长度差
**And** 最终切片与 Rewritten Chunk 完全相等。

### AC-3: Chunk 之前的图片只平移范围 (FR-5, FR-7, NFR-COMP-2)

**Given** Chunk 本身不与图片相交，但同一章节在 Chunk 之前存在 Rewrite Edit
**When** 系统映射该 Chunk
**Then** Chunk 文本保持不变
**And** start/end 按此前 Edit 的累计长度差平移
**And** 精确切片校验成功。

### AC-4: 边界切入图片时采用但不引用 (FR-4, FR-9, FR-17, FR-18)

**Given** Chunk 起点或终点位于一个图片表达式内部
**When** 系统处理该 Search Result 及其 canonical Chunk
**Then** Search Result 的 `content` 仍作为生成上下文采用
**And** 不产生 Citable Chunk 或 Evidence Sentence
**And** `rendered_range_mapping_failed` 仅增加到 `citation_resolution_counts`
**And** `rejected_chunk_count` 保持为 `0`。

### AC-5: 删除不可提供图片后保留正文 (FR-2, FR-6, FR-7, FR-15)

**Given** Chunk 完整包含一个 replacement 为空字符串的图片表达式及普通正文
**When** 系统映射该 Chunk
**Then** 图片表达式从 Rewritten Chunk 中删除
**And** mapped end 按删除长度收缩
**And** 普通正文仍可生成精确证据句。

### AC-6: 纯图片不进入文本证据 (FR-13, FR-14, FR-15)

**Given** 一个有效 Chunk 重写后仅包含图片 Markdown 和空白，或图片被删除后变为 `""` 或仅剩空白
**When** 系统执行分句
**Then** Chunk 仍计为 resolved 并进入 `input_chunk_count`
**And** 完全删除的 Chunk 具有 `text === ""` 和 `start === end`
**And** 不产生 Evidence Sentence
**And** 不向模型注入图片 URL 或空白证据。

### AC-7: 无图片 Chunk 行为不变 (FR-5, NFR-COMP-2)

**Given** 一个合法 Chunk 所属章节没有与其相关的 Rewrite Edit
**When** 系统解析和分句
**Then** Citable Chunk 和 Evidence Sentence 的文本、范围、顺序及 ID 与变更前一致。

### AC-8: 无源摘要采用但不引用 (FR-4, FR-7, FR-9)

**Given** 一个 summary Chunk 的范围为 `[0, 0)` 且内容不是 Source Markdown 的可定位切片
**When** 系统处理该结果
**Then** summary `content` 进入生成上下文
**And** Citation 映射计为 `invalid_source_range`
**And** 不制造 SourceReference。

### AC-9: 原文不一致采用但不引用 (FR-4, FR-7, FR-9, NFR-REL-1)

**Given** Chunk 内容与其 Source Markdown 范围仅在 HTML entity、空白或 Unicode 表示上不同
**When** 系统处理该结果
**Then** 原始 retrieve `content` 仍进入生成上下文
**And** Citation 映射计为 `source_text_mismatch`
**And** 系统不通过解码或规范化制造引用。

### AC-10: 限定外部调用与禁止内容日志 (FR-18, NFR-PERF-2, NFR-SEC-1, NFR-SEC-2)

**Given** 一次包含多个同文档 Search Result 的聊天检索
**When** 系统加载 canonical Chunk 并解析图片重叠范围
**Then** 每个 Search Result 恰好调用一次 `knowledge.getChunk()`
**And** 同一 Knowledge 的 artifact 仍只加载一次
**And** 不增加其他 WeKnora、数据库或图片网络调用
**And** 聚合日志不包含 Chunk 文本、replacement 或图片路径
**And** Workspace 和 artifact 所有权校验仍然执行。

## Edge Cases and Error Scenarios

- EC-1: Chunk 起点等于 Edit 起点且终点等于 Edit 终点，可引用映射必须完整重写。
- EC-2: Chunk 起点位于 Edit 内部但终点在 Edit 之后，结果仍采用，但不可引用。
- EC-3: Chunk 起点在 Edit 之前但终点位于 Edit 内部，结果仍采用，但不可引用。
- EC-4: Chunk 与 Edit 仅边界相接不算相交，可正常建立引用映射。
- EC-5: Chunk 完整包含连续多张图片，其中部分 replacement 为同源 URL、部分为空字符串，必须按统一 Edit 顺序映射引用文本。
- EC-6: Chunk 位于多个 Rewrite Edit 之后，mapped start/end 必须包含所有先前 Edit 的累计长度差，包括负差值。
- EC-7: 图片重写后可引用文本长度可以增长、缩短或不变；不得假设 replacement 比源表达式更长。
- EC-8: Chunk 跨越 Markdown 标题边界时，结果文本仍采用，但不得跨章节拼接引用证据。
- EC-9: `image_manifest` 缺失或加载失败时，结果文本仍采用；Citation 映射使用文档生成的权威删除/保留语义。
- EC-10: replacement 中含 URL 编码、query string 和可选图片 title 时，Citable Chunk 必须逐字符等于章节结果。
- EC-11: 重写后的普通文本含与图片 alt 文本相同的内容时，只按坐标处理，不得通过文本搜索选择引用位置。
- EC-12: `AbortSignal` 在 artifact 加载期间触发时，保持现有取消语义；不得返回部分构造结果。

## API Contracts

本功能不新增或修改网络 API。内部映射契约定义如下；实现可以使用等价命名，但语义和不变量不得变化。

现有网络端点 `GET /api/documents/:documentId` 继续返回已重写章节；聊天检索仍通过现有 `POST /api/sessions/:sessionId/messages` SSE 契约工作，两者均无请求或响应字段变更。

```ts
interface RewriteEdit {
  /** Absolute UTF-16 offsets in the source artifact. */
  sourceStart: number;
  sourceEnd: number;
  /** Exact Markdown used in the rendered section; empty means removal. */
  replacement: string;
}

interface MappedSourceRange {
  /** Section-relative UTF-16 offsets in Rendered Section Markdown. */
  start: number;
  end: number;
  /** Exact rewritten source slice; may be empty when start === end. */
  text: string;
}

interface SectionMapping {
  sectionId: string;
  sourceStart: number;
  sourceEnd: number;
  mapSourceRange(start: number, end: number): MappedSourceRange | undefined;
}
```

`mapSourceRange()` 的成功后置条件：

```ts
const mapped = mapping.mapSourceRange(chunk.start_at, chunk.end_at);
if (mapped) {
  section.markdown.slice(mapped.start, mapped.end) === mapped.text;
}
```

检索层继续输出现有模型：

```ts
interface CitableChunk {
  chunkId: string;
  documentId: string;
  sectionId: string;
  /** Rewritten Chunk text in rendered section coordinates; may be empty. */
  text: string;
  start: number;
  end: number;
  score: number;
}
```

失败继续使用现有聚合原因，不新增业务错误响应：

```ts
type RelevantRejectionReason =
  | "invalid_source_range"
  | "source_text_mismatch"
  | "section_mapping_missing"
  | "rendered_range_mapping_failed"
  | "rendered_text_mismatch";
```

## Data Models

### 8.1 Rewrite Edit

| Field | Type | Constraints |
| --- | --- | --- |
| `sourceStart` | `number` | 非负整数；Source Markdown 绝对 UTF-16 起点；inclusive |
| `sourceEnd` | `number` | 整数且大于 `sourceStart`；exclusive |
| `replacement` | `string` | Rendered Section Markdown 使用的精确替换；允许空字符串 |

### 8.2 Mapped Source Range

| Field | Type | Constraints |
| --- | --- | --- |
| `start` | `number` | Rendered Section Markdown 内非负 UTF-16 起点；inclusive |
| `end` | `number` | 大于或等于 `start`；完全删除的 resolved Chunk 必须使用 `end === start`；exclusive |
| `text` | `string` | 必须等于章节 `[start, end)` 切片；`start === end` 时必须为 `""` |

### 8.3 Persistence

N/A — Rewrite Edit 和 Mapped Source Range 仅在单次 artifact 解析与检索请求内存中存在。本功能不新增数据库实体、字段、迁移或缓存格式。

## Out of Scope

- OS-1: 不修改或重新处理 WeKnora 已存储的 artifact、Chunk、embedding、summary 或索引。
- OS-2: 不新增 Knowledge Search 失败后的 hybrid-search、其他检索端点、相邻 Chunk 加载、parent Chunk 加载或二次检索。
- OS-3: 不尝试为无源 summary Chunk 创建引用，不允许引用合成摘要替代原文。
- OS-4: 不对 `source_text_mismatch` 增加 HTML entity 解码、模糊匹配、Unicode 归一化或全文搜索修复。
- OS-5: 不支持 Chunk 边界切入图片表达式时的引用 fragment 拆分或边界裁剪；该结果只作为 uncitable context 使用。
- OS-6: 不改变前端引用按钮、Citation Point 合并、Markdown 高亮或定位失败 UI。
- OS-7: 不增加图片内容理解、OCR、图像模型证据。
- OS-8: 不改变 SSE、REST 或持久化契约；检索诊断从 rejection 语义改为 adoption 与 Citation 映射语义。

## 10. Verification Matrix

| Requirement | Required verification |
| --- | --- |
| FR-1–FR-3 | 单元测试证明章节输出与映射使用同一 Edit 结果，多 Edit 顺序稳定 |
| FR-4–FR-11 | `resolveRetrievedChunks` 行为测试覆盖全部采用、完整包含、边界切入、summary、源不匹配和顺序保持 |
| FR-12–FR-16 | 生成输入与分句测试覆盖全部 adopted context、可引用坐标、纯图片行和空映射 |
| FR-17–FR-19 | 结构化日志集成测试覆盖 `resolved=result`、`rejected=0`、Citation 映射统计与敏感内容缺失 |
| NFR-PERF-1–2 | 代码审查确认每个结果一次 `getChunk()`、单次 artifact 构造 Edit、无其他新增网络/数据库调用 |
| NFR-COMP-1–2 | TypeScript typecheck、相关 Vitest、现有引用回归测试通过 |

本规格已由项目维护者批准为 **Approved**，实现前置条件已满足。
