# 后端结构化日志与检索引用可观测性规格

**Status:** Draft
**Author:** Codex
**Date:** 2026-07-23
**Reviewers:** 项目维护者
- 适用范围：`apps/web`
- 相关文档：[`reference-highlight-spec.md`](../retrieval/reference-highlight-spec.md)、[`knowledge-file-upload-spec.md`](../knowledge/knowledge-file-upload-spec.md)（部分条款已被 [`unified-file-lifecycle-spec.md`](../knowledge/unified-file-lifecycle-spec.md) 取代）、[`workspace-isolation-boundaries.md`](../workspace-isolation-boundaries.md)

## Context（背景与目标）

当前 `apps/web` 是 SolidStart SSR 应用，后端同时承担同源 REST、聊天 SSE、PostgreSQL/Drizzle 持久化、WeKnora 检索与文档工件读取，以及 OpenAI-compatible 流式回答生成。现有后端没有统一日志接口、请求关联 ID、结构化事件或敏感字段脱敏，线上故障无法稳定回答“哪个请求、哪个 Workspace、在哪个依赖和阶段失败”。

检索引用链路尤其需要阶段化观测：WeKnora 返回结果后，应用还会执行 Workspace 范围过滤、Chunk 加载、原文精确回溯、章节映射、分句、模型引用标签解析和句级 Reference 持久化。仅记录最终 HTTP 状态不能区分“没有检索结果”“结果无法回溯”“分句全部被拒绝”“模型没有生成有效引用”等故障。

本规格定义服务端结构化日志的事件、字段、级别、关联方式、脱敏规则和失败语义。日志的目标是支持运行状态判断、请求追踪、依赖故障定位和检索引用质量漏斗分析；日志不是用户内容存档、审计账本、指标数据库或分布式追踪的替代品。

成功标准：维护者可仅凭同一 `request_id` / `operation_id` 下的结构化日志，定位一次 REST 或聊天请求的终态；对聊天请求能区分检索、证据解析、分句、模型生成和引用解析阶段；任何默认日志均不泄露凭据、用户问题、聊天正文、知识正文、文件内容或模型提示词。

## 2. 术语与设计原则

- **结构化日志（Structured Log）**：写到进程标准输出的一行一个 JSON 对象，字段名和类型稳定，不依赖自由文本解析。
- **事件名（Event Name）**：使用稳定的点分小写名称，例如 `request.completed`、`retrieval.completed`。
- **请求 ID（Request ID）**：应用服务端为每个入站 HTTP 请求生成的 UUID，在请求终态日志和响应头之间关联。
- **操作 ID（Operation ID）**：一次跨多个阶段的长操作 ID。聊天 SSE、上传和其他长任务使用；同一操作下的所有阶段事件共享该值。
- **规范化路由（Route Template）**：不包含实际资源 ID 或查询参数的路由模板，例如 `/api/sessions/:sessionId/messages`。
- **内容数据（Content Data）**：用户问题、历史消息、回答、检索改写、证据句、文档正文、卡片内容、Session 标题、文件内容等可能包含个人或业务信息的文本。
- **证据漏斗（Evidence Funnel）**：检索结果依次经过范围校验、Chunk 回溯、分句和引用解析后留下的聚合计数。
- **终态事件（Terminal Event）**：表示一次请求或业务操作已经完成、失败或取消的事件。

设计原则：

1. 正常 HTTP 请求只记录一条 `request.completed`，不同时记录成对的 started/completed 访问日志。
2. 长操作可记录必要的阶段终态，但不得为循环、token、SQL 或每个证据句逐项写 `info`。
3. 默认记录计数、ID、分类和耗时，不记录内容。
4. 业务错误使用稳定 `error.code`；自由文本 `error.message` 只能来自受控映射或经过脱敏。
5. 日志失败不得改变业务响应或导致进程崩溃。

## Functional Requirements（功能需求）

### 3.1 日志基础设施与上下文

- FR-1: 服务端 **MUST** 提供一个统一日志接口；业务代码不得直接使用 `console.log`、`console.warn` 或 `console.error` 写业务日志。
- FR-2: 每条日志 **MUST** 是单行合法 JSON，并至少包含 `timestamp`、`level`、`event`、`service`、`environment` 和 `version`；字段无值时必须省略，不得用字符串 `"undefined"` 或 `"null"` 代替。
- FR-3: `timestamp` **MUST** 是 UTC ISO 8601 时间；`level` **MUST** 为 `debug | info | warn | error | fatal`；`event` **MUST** 来自本规格定义的稳定事件集合。
- FR-4: 应用 **MUST** 为每个入站 HTTP 请求生成服务端 UUID `request_id`，将其写入该请求产生的全部服务端日志，并通过响应头 `X-Request-ID` 返回。应用不得直接信任客户端传入值作为内部请求 ID。
- FR-5: 聊天 SSE、文件上传及其他跨阶段长操作 **MUST** 生成 `operation_id`；同一操作的检索、生成、引用解析和终态事件必须共享该值。
- FR-6: 请求上下文 **MUST** 能跨 `await`、异步生成器和下游调用传播，业务函数不应为每次日志调用手工逐层传递完整公共字段。
- FR-7: 存在可信业务上下文时，日志 **MUST** 使用 `workspace_id`、`session_id`、`message_id`、`knowledge_base_id`、`document_id`、`card_id` 等明确字段；不得把多个资源 ID 拼成自由文本。
- FR-8: 只有存在独立、可信的内部用户标识时才 **MAY** 写 `actor_id`；用户邮箱、登录名或凭据不得被当作 actor 标识记录。
- FR-9: 日志级别 **MUST** 可通过 `LOG_LEVEL` 配置；生产环境默认 `info`，开发和测试环境默认值可由运行配置确定。无效级别必须在启动时失败并写 `service.startup_failed`。
- FR-10: 应用启动成功 **MUST** 写一条 `service.started`；必要配置缺失、数据库无法打开或日志配置非法导致服务不能启动时 **MUST** 写 `service.startup_failed`，随后保持现有启动失败语义。

### 3.2 HTTP 请求终态

- FR-11: 每个进入应用 API 路由的 HTTP 请求 **MUST** 恰好写一条 `request.completed`，包括 `request_id`、`method`、规范化 `route`、`status` 和 `duration_ms`。
- FR-12: `request.completed` **SHOULD** 在可获取时包含 `response_size_bytes`、`workspace_id` 和相关资源 ID；不得记录请求体、响应体、原始 URL、查询字符串或路由参数拼接后的路径。
- FR-13: 健康检查和静态资源 **MAY** 不记录；其他成功 API 请求不得被无条件丢弃。若未来采样成功请求，错误、警告、长操作终态和安全相关事件不得采样。
- FR-14: 客户端 IP 只有在部署已声明可信代理边界时才 **MAY** 从代理头读取，并且必须截断或不可逆哈希；否则不得记录代理头中的 IP。`user_agent` **MAY** 记录，但单字段必须有长度上限。
- FR-15: HTTP `400` 和普通 `404` 的请求终态默认使用 `info`；`403`、`409`、`413` 使用 `warn`；`500`、`502`、`504` 和未捕获异常使用 `error`。取消的 SSE 使用 `info`，不得误报为服务错误。
- FR-16: 未捕获异常 **MUST** 产生带 `error.type`、稳定 `error.code`、脱敏 `error.message` 和 `failure_stage` 的错误日志；仅意外服务端异常 **MAY** 带脱敏后的 `error.stack`，已知校验与业务拒绝不得输出堆栈。

### 3.3 下游依赖

- FR-17: WeKnora 和 OpenAI-compatible 操作失败或超时时，日志 **MUST** 标识 `upstream.service`、`upstream.operation`、`upstream.status`（若有）、`upstream.duration_ms`、`upstream.attempt`、`timed_out` 和 `cancelled`。
- FR-18: 成功的每条 SQL 和每个模型 token **MUST NOT** 单独记录。数据库只记录打开/迁移失败、事务失败和超过可配置阈值的慢操作；模型流只记录请求级首 token 和终态统计。
- FR-19: 下游错误正文不得直接透传到日志。应用 **MUST** 先映射稳定错误码；只有经过统一脱敏与长度限制的消息才可写入 `error.message`。
- FR-20: Knowledge Search 不执行业务层降级或重试。`search.knowledge()` 失败时检索终态 **MUST** 记录 `attempt_count: 1`、稳定的上游 operation 和脱敏错误，不得记录原始上游错误正文。

### 3.4 聊天生成终态

- FR-21: 一次聊天操作正常完成 **MUST** 写 `message.generation.completed`；模型或检索失败写 `message.generation.failed`；客户端断开或 `AbortSignal` 取消写 `message.generation.cancelled`。三者必须互斥且每次操作恰好一个。
- FR-22: 聊天终态 **MUST** 包含 `operation_id`、`workspace_id`、`session_id`、用户 `message_id`、阶段 `failure_stage`（失败时）、`history_message_count`、`input_chars`、`output_chars`、`duration_ms` 和 `cancelled`。
- FR-23: 正常模型生成完成 **SHOULD** 记录 `model`、`time_to_first_token_ms`、总耗时和引用漏斗汇总；不得记录模型 Base URL 中的凭据、请求头、prompt、query、history、evidence 或输出正文。
- FR-24: 取消发生时，`message.generation.cancelled` **MUST** 记录当时阶段 `retrieval | artifact_resolution | generation | citation_parsing | persistence | sse_delivery`；取消不得产生 `message.generation.failed`。
- FR-25: `empty_answer`、`configuration_error` 和 `provider_error` **MUST** 保持现有 SSE 错误契约，并分别映射为稳定日志错误码；SSE `error.data.detail` 和日志 `error.message` 均必须经过同一敏感信息检查，但两者不要求内容相同。

### 3.5 Retrieve 返回与证据回溯

- FR-26: 每次 `retrieve()` 正常返回 **MUST** 写一条 `retrieval.completed`。无可检索 Knowledge 与已执行 Knowledge Search 分别通过 `outcome = no_scope | evidence_ready` 区分；零结果和零可引用结果仍是 `evidence_ready`。
- FR-27: `retrieval.completed` **MUST** 包含：`attempt_count`、`scoped_knowledge_base_count`、`scoped_document_count`、`result_count`、`distinct_result_document_count`、`resolved_chunk_count`、`rejected_chunk_count`、`citation_resolved_chunk_count`、`uncitable_chunk_count`、`evidence_sentence_count` 和 `duration_ms`。
- FR-28: 检索日志 **MUST** 只用 `query_chars` 表示查询规模；不得记录原始 query、历史消息或 Search Result/Chunk 内容。
- FR-29: Citation 映射失败 **MUST** 按以下稳定原因聚合：`outside_workspace_scope`、`chunk_load_failed`、`document_artifact_load_failed`、`invalid_source_range`、`source_text_mismatch`、`section_mapping_missing`、`rendered_range_mapping_failed`、`rendered_text_mismatch`。
- FR-30: 每个 Search Result 都作为生成上下文采用，因此 `resolved_chunk_count === result_count` 且 `rejected_chunk_count === 0`。`citation_resolution_counts` 所有原因之和 **MUST** 等于 `uncitable_chunk_count`，且 `citation_resolved_chunk_count + uncitable_chunk_count === result_count`。
- FR-31: 单个候选无法引用不得默认产生一条 `info` 或 `warn`。实现 **MAY** 在 `debug` 下采样 `retrieval.citation_unresolved`，但只能记录资源 ID、范围、长度、分数和原因，不得记录 Search Result、Chunk 或文档文本。
- FR-32: `search.knowledge()` 失败时 **MUST** 写 `retrieval.failed`，包含尝试次数、失败类别、上游状态和耗时；取消只由聊天取消终态表示，不得同时写错误级别的 `retrieval.failed`。
- FR-33: `retrieval.completed` **SHOULD** 分别记录 `upstream_duration_ms`、`artifact_resolution_duration_ms` 和 `sentence_split_duration_ms`，以便区分上游、工件加载和本地处理耗时。

### 3.6 分句与句级证据

- FR-34: 分句统计 **MUST** 汇总进 `retrieval.completed`，至少包含 `input_chunk_count`、`candidate_sentence_count`、`evidence_sentence_count`、`duplicate_sentence_count`、`unsplittable_chunk_count`、`sentence_limit` 和 `sentence_limit_reached`。
- FR-35: 以下不变量 **MUST** 成立：`input_chunk_count = citation_resolved_chunk_count`；`evidence_sentence_count <= sentence_limit`；达到 60 句上限并存在未处理候选时 `sentence_limit_reached = true`。
- FR-36: 生产 `info` 日志 **MUST NOT** 逐句记录 Sentence ID、`start`、`end` 或分数。`debug` 模式 **MAY** 对每次操作最多采样 5 句，只记录 `document_id`、`section_id`、`chunk_id`、临时 `sentence_id`、偏移、字符数和分数，不得记录 `text`。
- FR-37: 因整块缺乏可信句边界而拒绝、空白片段丢弃和坐标去重 **MUST** 使用独立计数，不得合并为泛化的 `dropped_count`。

### 3.7 引用标签解析与持久化

- FR-38: 完整模型输出完成引用解析后 **MUST** 写一条 `citation.parsed`；无证据或无引用也必须记录零计数，以区分未运行和正常零结果。
- FR-39: `citation.parsed` **MUST** 包含 `available_evidence_sentence_count`、`observed_cite_tag_count`、`syntactically_valid_tag_count`、`resolved_citation_occurrence_count`、`unknown_sentence_id_count`、`unattached_tag_count`、`duplicate_tag_count`、`claim_part_count`、`text_part_count`、`unique_reference_count`、`referenced_document_count`、`referenced_section_count` 和 `duration_ms`。
- FR-40: 引用统计 **MUST** 满足：`resolved_citation_occurrence_count` 统计可绑定且能解析到本次证据表的有效标签出现次数；`unique_reference_count` 统计去重后持久化的句级 Reference；重复 ID 不得增加 `unique_reference_count`。
- FR-41: 模型输出了 cite 标签但 `unknown_sentence_id_count > 0` 或 `unattached_tag_count > 0` 时，`citation.parsed` 使用 `warn`；有可用证据但 `observed_cite_tag_count = 0` 时 **SHOULD** 使用 `warn`。无证据且无引用是正常 `info`。
- FR-42: 日志不得尝试以启发式方式判断无引用文本是否为“事实 Claim”，因此不得输出声称代表事实覆盖率的 `uncited_claim_count` 或 `citation_coverage_ratio`。`claim_part_count` 只表示成功解析出引用的 `AnswerPart.type = "claim"` 数量。
- FR-43: `citation.parsed` 不得记录模型输出、Claim 文本、证据文本或 cite 标签周围上下文。未知 Sentence ID **MAY** 记录最多 5 个整数样本；这些样本必须仅来自服务端生成的临时 ID 空间。
- FR-44: 引用持久化失败 **MUST** 使聊天操作进入 `message.generation.failed`，并记录 `failure_stage = persistence`；不得记录包含 `parts_json` 或 `references_json` 正文的 SQL 参数。
- FR-45: 前端 `deriveCitationPoints()`、Markdown Text Node 定位和点击高亮发生在浏览器，本后端日志实现 **MUST NOT** 声称已观测这些结果。后续如需观测，必须另行定义受限的客户端遥测接收协议。

### 3.8 文件、Session、Workspace 与卡片业务事件

- FR-46: 以下成功状态变化 **SHOULD** 使用 `info` 记录稳定事件：`workspace.switched`、`session.created`、`session.renamed`、`session.forked`、`document.upload.completed`、`document.parsing.status_changed`、`card.created`、`card.reordered`。
- FR-47: 文件上传日志 **MUST** 只记录大小、MIME、扩展名、Knowledge Base ID、结果 Document/Knowledge ID、状态和耗时；文件名必须省略或使用不可逆哈希，不得记录文件内容、multipart 内容或完整路径。
- FR-48: Session 标题、卡片内容和消息内容不得记录。重命名事件只记录 Session ID、结果和标题字符数；卡片事件只记录 Card ID、Workspace ID 和位置变化计数。
- FR-49: 文档解析状态变化必须记录前后状态、`enable_status`、Document/Knowledge ID 和耗时；上游 `error_message` 不得原样写入日志。

## Non-Functional Requirements（非功能需求）

- **NFR-SEC-1**：任何级别的日志均 **MUST NOT** 包含 `WEKNORA_EMAIL`、`WEKNORA_PASSWORD`、OpenAI API Key、JWT、refresh token、`Authorization`、Cookie、Set-Cookie、Session token 或数据库连接凭据。
- **NFR-SEC-2**：任何级别的日志均 **MUST NOT** 包含用户邮箱、聊天 message/history 正文、query、LLM prompt/output、Search Result、检索证据、Chunk/文档正文、卡片 content、Session title、文件内容、完整文件路径、上游 span input/output 或原始请求/响应体。
- **NFR-SEC-3**：统一日志接口 **MUST** 对字段名进行递归脱敏，至少覆盖大小写及常见命名变体：`authorization`、`cookie`、`set-cookie`、`password`、`token`、`api_key`、`access_token`、`refresh_token`、`request.body`、`response.body`。命中后值替换为固定文本 `[REDACTED]`，不得只部分遮盖凭据。
- **NFR-SEC-4**：自由文本字段 **MUST** 有最大长度并移除 CR/LF 等日志注入字符；单条序列化日志 **MUST NOT** 超过 16 KiB。超限时必须丢弃或截断非关键自由文本并标记 `truncated: true`，不得截断到非法 JSON。
- **NFR-SEC-5**：日志中的 Workspace 和资源 ID 用于关联，不构成授权依据；记录日志不得绕过现有 Workspace 隔离检查，也不得因记录另一个 Workspace 的上游异常而泄露其内容。
- **NFR-REL-1**：日志序列化或输出失败 **MUST NOT** 改变 HTTP/SSE 业务终态、回滚已完成事务或导致未捕获异常；实现应使用最小安全回退写入固定错误事件。
- **NFR-REL-2**：同一次请求的 `request.completed` 和同一次聊天操作的生成终态必须恰好一次；重复日志调用必须能通过测试检测，不得依赖日志后端去重。
- **NFR-PERF-1**：日志接口 **MUST NOT** 在请求路径同步调用远程日志服务。首版只写标准输出，由部署环境负责收集。
- **NFR-PERF-2**：聚合计数应在现有遍历中累积，不得为日志重新扫描文档正文、模型输出或数据库结果；不得复制大型内容对象后再删除敏感字段。
- **NFR-PERF-3**：高频成功事件不得按 token、句子、Chunk 或 SQL 逐项写 `info`；每次聊天在不含错误与 debug 采样时，除 `request.completed` 和业务终态外，检索与引用阶段合计最多写两条 `info/warn` 日志。
- **NFR-COMP-1**：日志功能 **MUST NOT** 修改现有 REST/SSE 响应体、数据库表或 `AnswerPart` / `SourceReference` 契约；新增 `X-Request-ID` 响应头属于兼容扩展。
- **NFR-COMP-2**：日志字段允许向后兼容地新增；删除字段、更改类型、复用事件名表达不同语义属于破坏性变更，必须先修订本规格。
- **NFR-TEST-1**：测试 **MUST** 使用内存 sink 捕获结构化对象，不得依赖 stdout 文本快照或真实远程日志服务；测试结束后不得污染其他测试的全局 logger 状态。

## 5. 事件与级别目录

| 事件 | 正常级别 | 触发条件 | 必要关联字段 |
| --- | --- | --- | --- |
| `service.started` | `info` | 服务完成必要初始化 | `service`, `environment`, `version` |
| `service.startup_failed` | `fatal` | 必要初始化失败 | `error`, `failure_stage` |
| `request.completed` | 按 FR-15 | API 请求完成 | `request_id`, `method`, `route`, `status`, `duration_ms` |
| `message.generation.completed` | `info` | 聊天完整生成并持久化 | `operation_id`, Workspace/Session/Message ID、耗时 |
| `message.generation.failed` | `error` | 检索、模型、解析或持久化失败 | `operation_id`, `error`, `failure_stage` |
| `message.generation.cancelled` | `info` | 客户端或 Signal 取消 | `operation_id`, `failure_stage`, `cancelled` |
| `retrieval.completed` | `info` | retrieve 正常得到任一 outcome | `operation_id`, outcome、漏斗计数、耗时 |
| `retrieval.failed` | `error` | 上游检索最终失败 | `operation_id`, `error`, `upstream` |
| `retrieval.chunk_rejected` | `debug` | 被采样的单候选拒绝 | 资源 ID、原因、范围长度 |
| `retrieval.sentence_sample` | `debug` | 被采样的句子元数据 | 资源 ID、偏移、字符数、分数 |
| `citation.parsed` | `info` / `warn` | 完整模型输出完成解析 | `operation_id`, 引用计数、耗时 |
| `document.upload.completed` | `info` | 上游创建 Knowledge | Workspace/KB/Document ID、文件元数据 |
| `document.upload.failed` | `warn` / `error` | 上传被拒绝或依赖失败 | Workspace/KB ID、错误码、耗时 |
| `document.parsing.status_changed` | `info` / `warn` | 解析状态变化 | Workspace/KB/Document ID、前后状态 |
| 其他业务状态事件 | `info` | FR-46 所列状态变化 | 对应资源 ID、结果、耗时 |

错误对象：

```ts
interface LogError {
  type: string;
  code: string;
  message?: string;
  stack?: string;
  retryable?: boolean;
}

interface UpstreamLogContext {
  service: "weknora" | "openai-compatible";
  operation: string;
  status?: number;
  duration_ms: number;
  attempt: number;
  timed_out: boolean;
  cancelled: boolean;
  request_id?: string;
}
```

## API Contracts（内部日志契约）
本规格不新增业务 endpoint；唯一网络扩展是所有现有 `GET /api/...`、`POST /api/...`、`PATCH /api/...` 和 `DELETE /api/...` 响应携带 `X-Request-ID`。日志本身使用下列内部 TypeScript 契约并写入 stdout。

### 6.1 公共日志结构

```ts
type LogLevel = "debug" | "info" | "warn" | "error" | "fatal";

interface LogEnvelope {
  timestamp: string;
  level: LogLevel;
  event: string;
  service: string;
  environment: string;
  version: string;
  request_id?: string;
  operation_id?: string;
  workspace_id?: string;
  actor_id?: string;
  session_id?: string;
  message_id?: string;
  knowledge_base_id?: string;
  document_id?: string;
  card_id?: string;
  error?: LogError;
  upstream?: UpstreamLogContext;
  truncated?: boolean;
}

interface Logger {
  debug(event: string, fields?: Readonly<Record<string, unknown>>): void;
  info(event: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(event: string, fields?: Readonly<Record<string, unknown>>): void;
  error(event: string, fields?: Readonly<Record<string, unknown>>): void;
  fatal(event: string, fields?: Readonly<Record<string, unknown>>): void;
}
```

Logger 必须在合并请求上下文、事件字段后执行递归脱敏、字段规范化、大小限制和单行 JSON 序列化。调用者传入的 `timestamp`、`level`、`service`、`environment`、`version`、`request_id` 不得覆盖可信上下文字段。

### 6.2 请求终态

```ts
interface RequestCompletedFields {
  method: string;
  route: string;
  status: number;
  duration_ms: number;
  response_size_bytes?: number;
  client_ip_hash?: string;
  user_agent?: string;
}
```

响应契约只新增：

```http
X-Request-ID: <server-generated UUID>
```

### 6.3 检索终态

```ts
type RetrievalOutcome = "no_scope" | "evidence_ready";

type CitationResolutionFailure =
  | "outside_workspace_scope"
  | "chunk_load_failed"
  | "document_artifact_load_failed"
  | "invalid_source_range"
  | "source_text_mismatch"
  | "section_mapping_missing"
  | "rendered_range_mapping_failed"
  | "rendered_text_mismatch";

interface RetrievalCompletedFields {
  outcome: RetrievalOutcome;
  query_chars: number;
  attempt_count: number;
  scoped_knowledge_base_count: number;
  scoped_document_count: number;
  result_count: number;
  distinct_result_document_count: number;
  resolved_chunk_count: number;
  rejected_chunk_count: number;
  citation_resolved_chunk_count: number;
  uncitable_chunk_count: number;
  citation_resolution_counts: Record<CitationResolutionFailure, number>;
  input_chunk_count: number;
  candidate_sentence_count: number;
  evidence_sentence_count: number;
  empty_fragment_count: number;
  duplicate_sentence_count: number;
  unsplittable_chunk_count: number;
  sentence_limit: number;
  sentence_limit_reached: boolean;
  upstream_duration_ms: number;
  artifact_resolution_duration_ms: number;
  sentence_split_duration_ms: number;
  duration_ms: number;
}
```

`no_scope` 时未执行阶段的计数和耗时写 `0`。`evidence_ready` 包括零 Search Result 或全部结果不可引用的情况；实现不得用缺失字段掩盖阶段是否执行。

### 6.4 引用解析终态

```ts
interface CitationParsedFields {
  available_evidence_sentence_count: number;
  observed_cite_tag_count: number;
  syntactically_valid_tag_count: number;
  resolved_citation_occurrence_count: number;
  unknown_sentence_id_count: number;
  unknown_sentence_id_sample?: number[];
  unattached_tag_count: number;
  duplicate_tag_count: number;
  claim_part_count: number;
  text_part_count: number;
  unique_reference_count: number;
  referenced_document_count: number;
  referenced_section_count: number;
  duration_ms: number;
}
```

## Data Models（数据模型与存储）

日志不写入应用数据库，也不新增 Drizzle 表。日志记录由部署环境从 stdout 收集；保留周期、索引、归档和访问控制由部署配置决定，不属于应用数据模型。

| 数据 | 权威来源 | 应用是否持久化到日志表 | 日志表示 |
| --- | --- | --- | --- |
| 请求上下文 | 当前 HTTP 请求 | 否 | `request_id` 和规范化元数据 |
| Workspace/资源归属 | 现有服务与数据库 | 否 | 已授权后的资源 ID |
| 检索内容 | WeKnora / 文档工件 | 否 | 聚合计数、原因和耗时 |
| 模型输入输出 | 当前生成操作 | 否 | 字符数、模型名、耗时和引用计数 |
| 日志记录 | stdout 收集器 | 否 | 单行 JSON |

## Edge Cases（边界情况）

- EC-1: 客户端传入伪造、超长或含换行的 `X-Request-ID` 时，服务端忽略该值并生成自己的 UUID。
- EC-2: 响应流在首字节前失败或 SSE 中途断开时，仍恰好记录一条 `request.completed` 和一个聊天终态；取消不产生错误终态。
- EC-3: 请求上下文跨并发请求传播时，日志不得串用另一个请求的 `request_id`、Workspace 或操作 ID。
- EC-4: 日志字段包含循环引用、BigInt、Error 或不可序列化值时，logger 必须安全规范化或丢弃该字段，不得使业务请求失败。
- EC-5: 错误消息或 stack 含 API Key、Authorization、Cookie、用户 query 或换行时，必须在输出前脱敏或移除。
- EC-6: 没有 enabled Knowledge 时，记录 `retrieval.completed(outcome=no_scope)`，不得调用上游，也不得记录空的 `retrieval.failed`。
- EC-7: Knowledge Search 返回结果后，每个 Search Result 都计入 adopted/resolved；canonical Chunk 不可加载或映射时仅增加 `citation_resolution_counts` 与 `uncitable_chunk_count`。
- EC-8: 部分 canonical Chunk 加载或映射失败时，记录聚合 Citation 映射失败原因并保留所有结果；同一候选只能归入一个最终原因。
- EC-9: 所有 Chunk 均不可回溯时，检索仍可正常完成并产生零证据；聊天可进入无证据生成路径。
- EC-10: 分句达到 60 句上限时，计数不得通过继续遍历完整文档获得；`sentence_limit_reached` 必须表明存在被上限阻止的候选。
- EC-11: 模型返回合法格式但不存在的 Sentence ID 时，标签不得形成 Reference，日志计入 `unknown_sentence_id_count`。
- EC-12: 同一 Claim 重复引用同一 Sentence ID 时，出现次数和 duplicate 计数增加，但只生成一个句级 Reference。
- EC-13: 有证据但模型未输出 cite 标签时，回答仍按现有业务协议处理，`citation.parsed` 为 `warn` 且所有引用计数为零。
- EC-14: 无证据的问候或闲聊没有 cite 标签时，`citation.parsed` 为正常 `info`，不得误报警告。
- EC-15: 日志 sink 写入失败时，业务请求继续完成；实现不得递归使用同一个失败 logger 记录 logger 自身错误。
- EC-16: 单条字段或日志超过大小上限时，资源 ID、事件、级别、时间和错误码必须保留，非关键文本先被移除，并设置 `truncated: true`。

## Acceptance Criteria（验收标准）

### AC-1: (FR-1、FR-2、FR-3、FR-4、FR-5、FR-6、FR-7、FR-8) 请求上下文隔离
Given 两个并发 API 请求，When 两者分别经过异步下游调用并产生日志，Then 每条日志都只包含所属请求的服务端 UUID，响应 `X-Request-ID` 与各自 `request.completed.request_id` 相同，且每个请求恰好一条终态访问日志。

### AC-2: （FR-2、FR-3）结构化输出边界
Given logger 接收普通结构化字段，When 写入 sink，Then 输出是单行合法 JSON，包含全部公共必要字段，时间为 UTC ISO 8601，且不超过 16 KiB。

### AC-3: （FR-11、FR-12、FR-13、FR-14、FR-15、FR-16）HTTP 终态分类
Given API 分别返回 200、400、403、404、409、413、500、502 和 504，When 请求结束，Then `request.completed` 的状态、规范化路由、耗时和级别符合本规格，且没有请求体、查询字符串或实际路径 ID。

### AC-4: （NFR-SEC-1、NFR-SEC-2、NFR-SEC-3、NFR-SEC-4）敏感字段脱敏
Given 嵌套对象、Error message 和 stack 中包含每种受禁字段及换行，When 任意级别写日志，Then 捕获输出不包含原秘密或内容，命中值为 `[REDACTED]` 或字段被移除，且 JSON 仍为单行。

### AC-5: （FR-21、FR-22、FR-23、FR-24、FR-25）聊天终态互斥
Given 聊天分别正常完成、provider 失败和客户端取消，When SSE 结束，Then 每次操作只产生 completed/failed/cancelled 中一个终态；取消使用 `info` 并包含取消阶段，不产生 error 级失败。

### AC-6: （FR-26、FR-27、FR-28）无检索范围
Given Workspace 没有 enabled Knowledge，When 聊天调用 retrieve，Then 不调用 WeKnora，记录 `outcome=no_scope`、零结果和零阶段耗时，只记录 query 字符数而不记录 query 内容。

### AC-7: （FR-26、FR-27、FR-29、FR-30）不可引用结果
Given Knowledge Search 返回 N 个结果且部分 canonical Chunk 不可加载或映射，When retrieve 完成，Then `resolved_chunk_count=N`、`rejected_chunk_count=0`，每个失败结果仅计入一个 Citation 映射原因，且未从生成上下文删除。

### AC-8: （FR-29、FR-30、FR-31、FR-32、FR-33）Citation 映射聚合
Given Search Result 覆盖每种 Citation 映射失败原因并包含可成功回溯结果，When 解析完成，Then 原因之和等于 uncitable，citation-resolved 加 uncitable 等于 result，全部采用结果顺序不变。

### AC-9: （FR-20、FR-27、FR-32）Knowledge Search 失败
Given `search.knowledge()` 返回上游错误，When 检索结束，Then 只产生 `retrieval.failed`，`attempt_count=1`、`upstream.operation=search.knowledge`，日志不含上游错误正文。

### AC-10: （FR-34、FR-35、FR-36、FR-37）分句统计不变量
Given Chunk 包含空白、重复坐标、无可信句界和超过 60 句的内容，When 分句完成，Then 各类计数独立且满足不变量，最多输出 60 句，`sentence_limit_reached=true`，`info` 日志不含句子文本或逐句偏移。

### AC-11: （FR-38、FR-39、FR-40、FR-41、FR-42、FR-43）引用标签分类
Given 模型输出包含有效、重复、未知、语法非法和无法绑定的 cite 标签，When 引用解析完成，Then 每类计数准确，只有有效已绑定 ID 生成 Reference，重复 ID 不增加 unique reference，日志不含输出或证据正文。

### AC-12: （FR-41、FR-42）零引用级别
Given 有证据但无 cite 与无证据问候两种输出，When 解析完成，Then 前者 `citation.parsed` 为 `warn`、后者为 `info`，且两者均不输出伪造的事实引用覆盖率。

### AC-13: （FR-44、FR-45）引用持久化失败与观测边界
Given 引用已解析但数据库持久化失败，When 操作终止，Then 记录 `message.generation.failed` 且 `failure_stage=persistence`，没有 `complete`，日志不包含 `parts_json`、`references_json` 或 SQL 参数正文。

### AC-14: （FR-17、FR-18、FR-19、FR-20）下游失败分类
Given WeKnora 和模型分别失败、超时和取消，When 记录下游上下文，Then service、operation、status、attempt、duration、timeout/cancel 分类正确，且没有凭据、请求头或原始错误响应。

### AC-15: （FR-46、FR-47、FR-48、FR-49）业务事件内容边界
Given 文件上传、解析失败、Session 重命名和卡片创建，When 业务事件写入，Then 只含资源 ID、状态、大小/扩展名或字符数等元数据，不含文件名明文、解析错误正文、标题或卡片内容。

### AC-16: （FR-9、FR-10）启动及 Sink 故障隔离
Given 无效日志级别、启动失败或测试 sink 在序列化或写入时抛错，When 服务启动或执行成功业务请求，Then 无效配置和启动失败产生对应启动终态，sink 故障不改变业务响应和持久化结果，且测试后其他用例使用的 logger 状态恢复。

### AC-17: （FR-4）协议兼容性
Given 现有 REST 与 SSE 合约测试，When 启用日志功能，Then 所有既有响应体、事件顺序和数据库结构保持不变，唯一新增网络字段为服务端生成的 `X-Request-ID`。

## 10. 实施边界与验证方式

规格批准后的实现顺序：

1. 建立 logger、脱敏、大小限制、内存测试 sink 和请求上下文。
2. 接入服务启动及 `request.completed`，验证 REST 与 SSE 终态恰好一次。
3. 接入下游和聊天生成终态。
4. 在现有检索/分句遍历中累积诊断计数并接入 `retrieval.completed/failed`。
5. 在终态引用解析中累积标签分类并接入 `citation.parsed`。
6. 接入上传、解析状态及其他必要业务状态事件。

验证必须覆盖：logger 单元测试、并发上下文隔离、REST 请求 smoke test、聊天 SSE 完成/失败/取消 smoke test、检索拒绝原因测试、分句上限测试、引用标签分类测试，以及现有应用测试和 type-check。测试断言结构化字段和不变量，不对时间戳、UUID 或完整 JSON 字符串做脆弱快照。

## Out of Scope（不在范围内）

- OS-1: 不选择或部署 Elasticsearch、Loki、Datadog、CloudWatch 等日志后端；首版只输出 stdout。
- OS-2: 不在本规格内定义日志保留周期、索引、告警路由、Dashboard 或值班流程，这些属于部署与运维策略。
- OS-3: 不实现 OpenTelemetry trace/span、跨服务 trace propagation 或指标采集；字段预留不代表已提供分布式追踪。
- OS-4: 不实现不可篡改审计账本。普通运行日志不能承担合规审计、计费或业务事实存证。
- OS-5: 不记录原始 HTTP body、SQL、模型 prompt/output、聊天内容、检索内容或文档内容，即使只在 debug 环境也不例外。
- OS-6: 不实现浏览器引用派生、高亮成功率或 UI 点击遥测；后端只观测到句级引用解析与持久化。
- OS-7: 不新增数据库表，不修改现有 REST/SSE body，不改变检索排序、分句、引用协议或错误业务语义。
- OS-8: 不根据日志字段计算事实正确率或事实引用覆盖率；需要内容级质量评估时应使用独立、受控且有数据治理的离线评测流程。

## 12. 待审阅决策

以下默认决策已写入本规格，审阅时如需调整必须同步修改对应需求与验收标准：

1. 应用始终生成自己的 `request_id`，不信任客户端传入 ID。
2. 首版输出目标为 stdout，不直接连接远程日志服务。
3. 单条日志最大 16 KiB；生产默认级别为 `info`。
4. Retrieve 与引用解析各用一条聚合阶段日志，不逐 Chunk、句子或 token 写 `info`。
5. 浏览器引用点合并和高亮遥测明确排除在后端日志首版之外。
