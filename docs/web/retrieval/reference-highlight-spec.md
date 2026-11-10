# Retrieval Citations 引用解析与版本化高亮协议规格

- **状态：** Approved（2026-07-28 corrective amendment；2026-08-04 v0.9.0 citations amendment；2026-08-05 citation-status split amendment）
- **作者：** Codex
- **日期：** 2026-07-25；2026-07-28 修订；2026-08-04 修订
- **审阅者：** 项目维护者
- **适用范围：** `apps/web`、`@sjtu-knowledge/weknora-sdk`
- **相关规格：** [`retrieval-image-rewrite-spec.md`](./retrieval-image-rewrite-spec.md)、[`assistant-markdown-streaming-spec.md`](../conversation/assistant-markdown-streaming-spec.md)、[`file-pane-retrieval-selection-spec.md`](./file-pane-retrieval-selection-spec.md)、[`workspace-isolation-boundaries.md`](../workspace-isolation-boundaries.md)

> **2026-07-28 修订说明：** 远程 Raft 会话复现确认两项独立缺陷：语义投影会把普通比较运算符 `>` 当作 Markdown 删除；前端在证据覆盖行首列表标记时插入哨兵会改变 GFM AST，令合法 span 报 `rendering-failed`。本修订补充上下文感知投影、结构安全 DOM 定位、projection version 切换及对应验收要求；不改变网络、数据库或持久化 span 契约。

> **2026-08-04 修订说明（v0.9.0 citations）：** WeKnora `/knowledge-retrieve` 升级到 `citations` + artifact 坐标模型，`content_segments` 已从响应和 SDK 中移除。本修订用 Citation 取代 Content Segment 作为引用权威，并重新定义 `result.content` 的生成上下文角色。本修订同时把正文的采用、投影、定位、诊断与验收条款改写为 citation 语义（流式过滤、引用标签解析、持久化、前端高亮、历史兼容条款的语义不变）。
>
> **N-1（wire 模型）：** `result.content` 是面向聊天的生成上下文，不是引用权威；`result.citations[]` 是唯一证据来源。每个 `Citation` 提供 `chunk_id`、`knowledge_id`、可选 `knowledge_base_id`、raw `text`、Go rune `[start_at, end_at)`、`content_revision`、`chunk_type`、`locatable` 和可选 `source_locators`。服务端 **MUST NOT** 恢复 `content_segments` alias，也 **MUST NOT** 要求 citations 是 `result.content` 的分区或与其拼接相等。
>
> **N-2（举证范围）：** 只有 `locatable = true` 且 `end_at > start_at` 的 citation 参与 Semantic Projection 与 artifact exact-slice。每个 citation 独立切分、校验和定位；禁止跨 citation 拼接自然句、合并文本或建立统一 offset。unit 的 raw snapshot 必须来自 citation 提供的 raw `text`。
>
> **N-3（不可引用降级）：** `locatable = false`、零范围、非法 rune 范围、`source_text_mismatch`、section/rendered 映射失败、artifact 加载失败、`artifact_available = false` 与 artifact revision 漂移都只把该 citation 的 raw `text` 放入 Uncitable Context；不得伪造 span、扩大证据范围或回退全文搜索。
>
> **N-4（artifact 版本固定）：** locator **MUST** 用 `result.parse_attempt` 请求 artifact，并在 `result.artifact_sha256` 存在时要求 `artifact.revision.markdownSha256` 相等。retrieval 的 artifact 缓存键是 `knowledgeId + parse_attempt`，同一 Knowledge 的同一 attempt 只加载一次；sha 在取回后校验，不参与缓存键。retrieval **MUST NOT** 要求 image manifest：manifest 缺失或加载失败不得令 citation 降级（引用坐标只依赖 Source Markdown）；只有固定版本读取的文档视图才要求 manifest 属于该 attempt，且该要求参与其 artifact 缓存键。`artifact_available = false` 时 **MUST NOT** 加载 artifact。
>
> **N-5（生成上下文与 residue）：** `result.content` **MUST** 作为生成上下文保留。当 citation 无法覆盖其可见文本时，把完整 `result.content` 作为该 result 的单个 Uncitable Context 传入，每条 result 至多一次。覆盖判定：`content` 被单一 citation `text` 包含，或移除该 result 全部 citation `text` 后无可见字符。部分覆盖时保留整段 `content`，不得拼接片段。citations 已覆盖时不重复发送；因此"不得同时发送 unit 正文与完整 `result.content`"（原 FR-31）以及"同一 result 不共存 units 与 Uncitable Context"（§6.1 不变量）由 N-5 取代。
>
> **N-6（引用完整性）：** `degraded` 只表示模型侧引用缺陷：存在可引用证据（registry 非空）却零解析引用，或出现任何引用协议错误。非空 `results` 但零 citable unit 时模型无证据可引，消息**保持 `complete`** 并设置 `CitationDiagnostics.noLocatableUnits = true`，UI 显示中性提示而非 amber 警告（2026-08-05 修订）。零 results 的 no-scope 轮次仍为 complete。
>
> **N-7（诊断事件）：** `retrieval.content_segment_chunk_invalid` 改为 `retrieval.citation_chunk_invalid`；`retrieval.result_segments_missing` 改为 `retrieval.result_citations_missing`（无 citation 且 `content` 非空）。新增 `retrieval.citation_locator_failed`、`retrieval.result_artifact_unavailable`、`retrieval.result_content_residue` 与 `retrieval.citation_identity_missing`（identity 缺失的 citation 被丢弃）。完成日志新增 `empty_citation_count`（可定位但投影不出 unit 的 citation 数）。事件只记录 result ID/rank、Knowledge ID、chunk ID、parse attempt、failure kind 与计数，不得包含正文。
>
> **N-8（parent expansion）：** 后端可额外返回 trusted `parent_text` citation。parent 与 child citation 各自独立成为 evidence units；不得假设 citations 只含 child chunk，也不得因 parent citation 文本未出现在 `result.content` 中而丢弃。
>
> §1、§2、§3、§4、§5、§8、§9 与 §11 的条款已按上述 N-1–N-8 改写为 citation 语义；正文只在本修订说明与术语来源处保留 "segment" 一词。§6.1 内部的单一 result 互斥不变量由 N-5 取代。
>
> **2026-08-05（N-6 拆分与 FR-25 澄清）：** `degraded` 被限定为模型侧缺陷（证据存在但未引用，或协议错误）；非空 results 但零 citable unit 不再降级，改由 `CitationDiagnostics.noLocatableUnits` 中性披露（服务端可于生成时确定性判定）。FR-25 的"非阻断"指完整性检查不参与 locator 成败判定，而不是不产生计数；`parent_text` citation 的身份已由服务端 attach 逻辑与客户端身份校验锁定，且上游可能不按 ID 提供 parent chunk，因此被排除在检查之外。对应更新 N-6、FR-6、FR-25、FR-37、FR-43a、NFR-PERF-1 与 AC 验收条款。

## 1. 目标、优先级与成功标准

本规格重构 enhanced retrieval、模型引用和前端高亮之间的协议，解决以下已确认问题：

1. enhanced retrieval 的 `result.content` 是面向聊天的裁剪文本，不提供统一、可信的 artifact 绝对偏移基准，也不保证覆盖或等于 citations 文本。
2. SDK 提供 `citations[]`；每条 citation 携带 raw artifact 文本、来源身份和 Go rune 绝对范围，是建立引用的权威输入。
3. 当前实现从合并后的 `result.content` 切分语义单元，再加载 `result.id/sub_chunk_id` 并通过文本搜索反向对齐；重复文本、跨块句子和顺序变化都可能使定位不确定。
4. 文档展示会按 `image_manifest` 重写或删除图片 Markdown，Source Markdown 与 Rendered Section Markdown 的偏移不同。
5. 当前图片 unit 的模型表述可能混入 result 级 `image_info`，但 artifact 只能定位图片 Markdown，无法证明该描述的逐图片来源。

本规格确立以下最高优先级不变量：

> `result.citations[]` 是可引用证据的唯一来源（见 N-1）。每个 citation 独立切分、校验和定位；禁止跨 citation 合并文本或建立统一 offset，也不要求 citations 分区或拼出 `result.content`。`result.content` 只作为生成上下文，在 citations 无法覆盖其文本时进入 Uncitable Context，永不获得引用 ID（见 N-5）。

成功必须同时满足：

- 每条可定位 citation 在自身范围内完成语义切分；后端不得跨 citation 形成 Citation Unit。
- 精确高亮只来自 `knowledge_id + [source_start, source_end) + artifact exact slice + source-to-rendered mapping`。
- 单条 citation 定位失败只降级该 citation；其 raw 文本进入不可引用上下文，不得猜测高亮位置。
- citation 来源身份存在但越界时拒绝整个 retrieval response，不得把越权正文交给模型；身份缺失的 citation 被丢弃并记录诊断。
- citations 无法覆盖 `result.content` 可见文本时，完整 `result.content` 作为该 result 的单条不可引用上下文进入生成输入，不分配 Model Citation ID。
- 图片 Markdown、图片链接和 result 级图片描述均不生成新的图片引用单元。
- Source 与 Rendered 坐标始终分离；图片 URL 重写导致的长度变化只由统一 mapping 处理。
- 前端只合并可证明兼容且间隙无语义的 ranges；不得吞入普通文本或 Markdown/运算符结构。
- 实时流式回答、引用完整性状态、快照持久化和历史引用兼容继续有效。
- Citation Unit 的模型文本必须保留比较符、箭头、代码符号等有语义的标点；Markdown 格式字符只有在其当前位置被证明承担语法作用时才可省略。
- exact-valid 的 rendered span 即使覆盖列表、标题、引用块或表格等行首 Markdown 结构，也必须在不改变原始 GFM 解析结果的前提下定位其可见内容。

### 1.1 规格优先级

本规格取代 `reference-highlight-spec.md` 的所有旧版本。发生冲突时，本规格还覆盖：

- `retrieval-image-rewrite-spec.md` 中以 canonical Chunk 为引用定位权威、每个 result 必须依赖 `getChunk()` 定位、边界失败时把 `result.content` 作为 uncitable context，以及图片证据句的相关条款；
- `assistant-markdown-streaming-spec.md` 中限制 `SourceReference`、生成内部模型或持久化引用契约变化的相关条款。

`retrieval-image-rewrite-spec.md` 定义的 Source-to-Rendered Rewrite Edit 语义继续有效，但其输入范围改为 Citation Unit 的 citation-derived source range。未被本规格明确修订的 Workspace 隔离、Markdown 安全、图片代理、流式加载态、取消和超时要求继续有效。

## 2. 术语

- **Retrieval Result**：WeKnora enhanced retrieval 返回的一个有序结果，包含独立的聊天投影 `content`、`citations[]`、`parse_attempt`、`artifact_sha256`、`artifact_available` 和来源/排名元数据。
- **Citation**：SDK 返回的一条连续、source-backed 证据，包含 raw `text`、`chunk_id`、`knowledge_id`、可选 `knowledge_base_id`、`content_revision`、`chunk_type`、`locatable` 和 Go rune `[start_at, end_at)`；可选 `source_locators` 仅透传，不参与定位。它是引用解析不可跨越的范围单位；多条 citation 文本不要求与 `result.content` 相等，也不要求覆盖它。
- **Uncitable Context**：无可信 artifact 范围的证据文本（`locatable = false`、零范围、定位失败、artifact 不可用或 revision 漂移）与未被 citations 覆盖的完整 `result.content`；它没有 Model Citation ID，不能产生 SourceReference 或高亮。
- **Raw Retrieval Snapshot**：本次生成采用的 result 原始文本及最小来源元数据。它用于审计，不直接作为模型协议结构。
- **Semantic Projection**：从单条 citation 的 raw `text` 确定性派生的模型可读文本；不得跨 citation 构造。
- **Citation Unit**：单条 Citation 内模型可独立引用的最小语义单元。优先是自然语言句子；无法形成句子的内容使用结构块。
- **Sentence Unit**：通过 sentence segmentation 得到的自然语言 Citation Unit。
- **Structure Unit**：标题、无终止标点短语、列表项、代码行或表格行等非自然语言 Citation Unit；本版不包含图片 unit。
- **Model Citation ID**：一次生成请求内从 `1` 连续分配的短整数，仅供模型输出引用标签。
- **Citation Fingerprint**：服务端计算的稳定 SHA-256 身份，用于去重、持久化和诊断；模型不输出该值。
- **Citation Locator**：以 citation 的来源身份、raw `text` 和 Go rune `[start_at, end_at)` 为起点，把单元映射为 Source/Rendered ranges 的可选定位信息。
- **Citation Span**：一个连续 canonical range，同时保存 Source Markdown 坐标、Rendered Section Markdown 坐标及生成时 revision。一个新 Citation Unit 至多产生一个 span。
- **Composite Artifact Revision**：`markdown.sha256 + image_manifest.sha256-or-missing + mapping_schema_version` 的版本化组合。
- **Evidence Snapshot**：Citation Unit 在生成时发送给模型的语义文本。引用无论是否可定位都必须保存该单元快照。
- **Located**：引用存在 locator，且 `mapping_schema_version` 相同，并在 current 或可验证的上一 attempt 的已知 section、已知 rendered offset 上通过 exact slice；SHA drift 不单独否定定位。
- **Stale**：引用生成时存在 locator，但 mapping schema 不兼容，或 current 与可用 previous attempt 均无法在已知 section/offset 上通过 rendered exact slice。
- **Snapshot Only**：引用生成时从未建立可信 locator，只能展示该引用单元的 Evidence Snapshot。
- **Citation Integrity Status**：助手消息级状态，取 `complete` 或 `degraded`；它描述模型输出引用协议是否完整合法，包括存在可引用单元时引用完全缺失的情况。非空 results 但零 citable unit 属于资料能力边界，保持 `complete` 并以 `noLocatableUnits` 中性披露（N-6）。
- **Citation Point**：浏览器从一个 Claim 的 references 派生的临时展示与导航对象。一个 point 表示一个连续的可验证 rendered 范围组，可能聚合多个 Citation Units；它不是持久化实体。

## 3. 端到端流程

1. 服务端校验 Session、Workspace 和用户选择的 enabled Knowledge 范围。
2. 服务端调用 enhanced retrieval，验证每个 result 及其 citations 的来源身份。
3. 服务端按 SDK 返回顺序逐 citation 处理；不得排序、拼接或合并 citations。
4. 对每条可定位 citation 独立构造 Semantic Projection，在 citation 内执行“句子优先、结构块兜底”的切分；图片表达式作为不可引用内容跳过。
5. 服务端用 `result.parse_attempt` 加载对应文档 artifact，严格校验 citation 的绝对范围和 source exact slice，再把每个单元的 citation-relative range 映射到 Source Markdown 绝对范围和 Rendered Section Markdown 范围。
6. 单条 citation 定位失败时，其 raw 文本进入 Uncitable Context；其他 citations 继续正常定位。
7. 服务端对去重后的 `knowledge_id + chunk_id` 执行旁路完整性检查（`parent_text` 除外）；检查失败只记录警告，不参与 locator 成败判定。
8. 当 citations 无法覆盖 `result.content` 的可见文本（N-5）时，服务端把完整 `result.content` 作为该 result 的单条 Uncitable Context；不分配 citation ID。
9. 服务端计算 stable fingerprint，按首次出现顺序分配短 Model Citation ID，并生成 unit registry、result groups 与不可引用上下文。
10. LLM 流式回答，在 Claim 原位置输出 `<cite ids="1,2"/>`；Uncitable Context 不得被引用。
11. 服务端过滤并解析引用标签；有效 ID 生成持久化 `SourceReference`，协议错误令消息进入 `degraded`。
12. 服务端原子持久化助手消息、引用、retrieval snapshots、Citation Integrity Status 和安全诊断计数，再发送 warning（如有）及 `complete`。
13. 前端验证 locator 和 current revision，按兼容 rendered ranges 派生 Citation Points；点击后显示合并高亮、stale 快照或 snapshot-only 单元快照。

## 4. 功能需求

### 4.1 Retrieval 采用、来源身份与降级边界

- **FR-1：** 服务端 **MUST** 只检索当前 Workspace 内、`parseStatus = "completed"` 且 `enableStatus = "enabled"`，并经请求范围校验的 Knowledge。
- **FR-2：** result 的 `knowledge_id` 和每条 citation 的 `knowledge_id` **MUST** 位于请求白名单内，且 citation identity 存在时必须等于 result identity。identity 不一致或越界是 provider contract violation：系统必须记录无正文诊断并拒绝整个 retrieval response，不得降级后继续生成。citation identity 缺失或为空时系统 **MUST** 丢弃该 citation、记录无正文 `retrieval.citation_identity_missing` warning，且不得把它的文本送入生成输入；不得因此拒绝整轮。
- **FR-3：** 存在 citations 时，服务端 **MUST** 以 SDK 返回顺序逐条处理 `locatable = true` 且 `end_at > start_at` 的 citation。不得按 source offset 重排、跨 citation 拼接、合并、补分隔符或构造统一 offset base；不得要求 citation 文本拼接等于 `result.content`，也不得假设 citations 覆盖 `result.content`。
- **FR-4：** 只有 citation 的 raw `text` 可以构造 Citation Units；`matched_content` **MUST NOT** 进入生成输入。`result.content` **MUST NOT** 与已被 citations 覆盖的文本重复发送，但按 N-5 判定存在未覆盖文本时 **MUST** 作为该 result 的单条 Uncitable Context 保留；它永不获得 citation ID。
- **FR-5：** citations 缺失或为空但 `result.content` 非空时，服务端 **MUST** 将完整 `result.content` 原样作为一个 Uncitable Context 采用。它不得分配 citation ID、生成 SourceReference、加入任何 `unitIds` 或参与高亮；不得截断或回退为伪 Citation Unit。
- **FR-6：** 缺少 citations 的 result **MUST** 记录 `retrieval.result_citations_missing` warning，字段至少包含 result ID、rank、Knowledge ID 和 `content_chars`，不得包含正文。非空 results 且零 citable unit 时按 N-6 处理：消息保持 `complete` 并设置 `noLocatableUnits`，不计 missing citation。
- **FR-7：** citations 存在但经语义投影后没有受支持文本单元（例如只有图片）时，系统 **MUST** 记录 `retrieval.result_has_no_supported_units` 无正文 warning，并令该 result 的 `unitIds` 为空。`result.content` 仍按 N-5 的覆盖判定决定是否进入 Uncitable Context；不得把图片文本或 `result.content` 伪装为 Citation Unit。单条可定位 citation 投影不出 unit 时计入完成日志的 `empty_citation_count`。
- **FR-8：** 每个 adopted result **MUST** 保存 Raw Retrieval Snapshot，至少包含 result ID、Knowledge ID、rank、score、match type、去重后的 sub-chunk IDs、原始 `content` 和最终 unit fingerprints；未被模型引用的 result 仍须进入审计 snapshot。

### 4.2 Citation 内语义切分与图片排除

- **FR-9：** 系统 **MUST** 分别基于每条 citation 的 raw `text` 构造 Citation Units，再尝试该 citation 的 locator。locator 成功与否不得改变 unit 文本、citation-relative 边界、顺序或 ID 分配基础。
- **FR-10：** 自然语言内容 **MUST** 使用 `Intl.Segmenter(["zh-CN", "en"], { granularity: "sentence" })` 或行为等价且确定性的分句器；常见英文称谓缩写不得错误拆开。
- **FR-11：** 分句后未覆盖的非空、受支持语义内容 **MUST** 以最小合理 Structure Unit 兜底。标题、无句号短语、列表项、代码行和表格行不得因为“不像句子”而被跳过。
- **FR-12：** Markdown 语法可以投影，但投影必须保守且上下文感知：普通文本、代码文本、表格值、链接可见标签、比较运算符和图形/代码箭头不得丢失。只有在当前位置被确定识别为 Markdown 语法的 emphasis delimiter、ATX heading marker、list marker、blockquote marker、code fence、table delimiter、链接 destination 等纯格式内容才可以不发送给模型；不得使用全局字符黑名单删除 `#`、`*`、`_`、`~`、反引号、`>` 或 `|`。
- **FR-13：** 后端 **MUST NOT** 生成新的 `kind = "image"` Citation Unit。Markdown 图片表达式、图片 destination、result 级 `image_info` 以及由 alt/title/filename/description 合成的图片表述均不是本版可引用内容。
- **FR-14：** 图片表达式边界不得被切成文本单元；系统应跳过完整图片表达式，并继续分别切分其前后受支持文本。仅含图片和空白的 citation 不生成 unit。代码块和行内代码中的图片语法属于正文，不得作为图片删除或拆开。代码围栏关闭符必须与开启符同类且长度不短于开启符。
- **FR-15：** 每个 Citation Unit **MUST** 完全包含于单条 Citation；即使自然句在两条 citations 的拼接视图中连续，也必须在 citation 边界处拆开。后端不得生成跨 citation 或多 span 的新 unit。
- **FR-16：** 投影与切分必须版本化且确定性。同一规则版本、同一 citation identity 和同一 citation `text` 必须产生相同 unit 文本、raw snapshot、相对 ranges 和顺序。
- **FR-16a：** Semantic Projection **MUST** 为每个保留字符维持其原始 citation-relative UTF-16 起止边界。语义文本允许折叠空白和省略已确认的 Markdown 语法，但 `rawSnapshot` 与 locator range 必须继续覆盖该 unit 对应的连续原始 source slice。投影规则改变时必须提升 `semanticProjectionVersion`；当前实现使用 version `6`，不得与旧版 fingerprint 混用。
- **FR-16b：** 服务端代码范围识别使用 `mdast-util-from-markdown` 与 GFM 扩展的原始 `position.offset`，不得通过搜索 token 文本重建位置；围栏行使用解析器的围栏事件定位。前端仍使用 Marked，服务端须关闭前端不支持的脚注语法。解析器升级须通过固定原文切片、真实前端渲染结果及既有引用定位回归测试；本试点不迁移前端渲染或引用分句规则。

### 4.3 Citation locator、artifact mapping 与 Chunk 完整性检查

- **FR-17：** locator 的权威输入 **MUST** 是 `citation.knowledge_id`、citation 的 raw `text`、`citation.start_at/end_at`（配合 `result.parse_attempt` 与 `result.artifact_sha256`）和对应 Source Markdown artifact；`result.id`、`result.start_at/end_at`、`sub_chunk_id` 及 `getChunk()` 返回范围不得参与定位计算。
- **FR-18：** provider 的 `start_at/end_at` 是 Source Markdown artifact 内 Unicode code-point（Go rune）的左闭右开 `[start, end)` 偏移。入口必须通过 artifact 的确定性 rune→UTF-16 boundary index 转换；负数、反向、非安全整数或超出 rune 长度的范围仅令该 citation 以 `invalid_source_range` 降级。
- **FR-19：** 转换后必须满足 `artifact.markdown.slice(citationCodeUnitStart, citationCodeUnitEnd) === citation.text`；否则仅该 citation 以 `source_text_mismatch` 降级。禁止 byte offset 猜测、HTML 解码、Unicode 归一化、编辑距离或全文搜索 fallback。
- **FR-20：** Citation Unit 的 citation-relative 边界来自 JavaScript regex 与 `Intl.Segmenter`，因此保持 UTF-16 code-unit 制式。绝对 Source range 必须由已转换的 `citationCodeUnitStart + unit.relativeCodeUnitStart/relativeCodeUnitEnd` 计算并逐字 exact 校验。持久化的 Source 与 Rendered ranges 均保持 JavaScript consumer 使用的 UTF-16 code-unit 制式；不得跨 citation 搜索相同文本。
- **FR-21：** 每个 span **MUST** 同时保存 Source Markdown 的绝对 `[start, end)` 和 exact text、Rendered Section Markdown 的 section-relative `[start, end)` 和 exact text、document/section identity、citation `chunk_id` 及 Composite Artifact Revision。
- **FR-22：** Source-to-Rendered 映射 **MUST** 复用文档展示的同一有序 Rewrite Edit 集合。图片 URL 重写或删除引起的长度变化只能由 `SectionMapping.mapSourceRange()` 计算；unit 完全避开 rewrite edit 时必须计入其前方 edits 的累计长度差。若异常输入令 unit range 切入 rewrite edit 内部，则该 citation 必须以 `rendered_range_mapping_failed` 降级，不得扩大证据范围。
- **FR-23：** Composite Artifact Revision **MUST** 包含 markdown artifact `sha256`、image manifest `sha256`（缺失使用明确 sentinel）和 `mapping_schema_version`；参与 rendered output 的映射规则变化必须提升 schema version，当前为 `4`。文档图片重写和章节划分使用与语义投影相同的代码范围；代码块中的标题不是章节边界。
- **FR-24：** artifact 加载、范围、source exact slice、section mapping 或 rendered exact slice 失败时，只降级当前 citation：其 raw 文本进入 Uncitable Context，不得伪造 span 或分配 Model Citation ID；同 result 其他 citations 不受影响。`artifact_available = false` 或 `artifact.revision.markdownSha256` 与 `result.artifact_sha256` 不一致时整个 result 的 citations 按同样方式降级。持久化契约仍保留 `locatorFailure` 供历史引用读取。
- **FR-25：** 服务端 **MUST** 按 `knowledge_id + chunk_id` 去重并执行 `getChunk()` 完整性检查。调用失败、返回 ID 不一致或返回 Knowledge ID 不一致时记录 `warn` 事件 `retrieval.citation_chunk_invalid`，不得改变已由 artifact 验证的 locator。`parent_text` citation 的身份已由服务端 attach 逻辑（parent 与 result 同 Knowledge）与身份校验锁定，且上游是否按该 ID 提供 parent chunk 尚未确认，因此**排除在检查之外**（纯 advisory 只增噪声）。"非阻断"指该检查不参与 locator 成败判定，而不是不产生计数：实现仍同步合并进完成日志的 `invalid_chunk_count` 以保证确定性。日志仅含 result ID/rank、citation index、chunk ID、Knowledge ID 和 failure kind；完成日志增加 `invalid_chunk_count`，所有日志不得包含正文。

偏移契约已通过真实 parent-expanded enhanced retrieval 响应抽样校验：`result.content` 为 4,714 个 Unicode code points，而两条 citation 文本合计 5,813 个；每条 citation 的 rune range 均分别 exact-slice Source Markdown。应用必须在 artifact 入口确定性转换 rune→UTF-16，再执行 source/rendered exact-slice 硬门槛；不得依赖 `result.content` 与 citation 文本拼接相等。

### 4.4 去重、fingerprint 和模型 ID

- **FR-26：** 跨 results 或 citations 指向相同 canonical evidence 的 unit **MUST** 只序列化一次，并保存全部 result memberships；citation 本身不得预先排序、合并或做部分重叠裁剪。
- **FR-27：** 位于不同文档、不同 revision 或不同 source ranges 的同文句子不得仅按文本去重。fingerprint 必须包含 document、section、source range 与 artifact revision，避免跨来源错误合并。
- **FR-28：** Citation Fingerprint **MUST** 使用带版本域分隔的确定性 SHA-256 输入，至少包含 unit kind、projection version、semantic text，以及 document、section、source range 和 revision。本版不存在无 span 的新 unit；历史 snapshot-only 引用按读取时兼容处理。
- **FR-29：** Model Citation ID **MUST** 在去重后按首次 result rank、citation 返回顺序和 unit 首次出现顺序，从 `1` 连续分配。它不得持久化为引用主键、DOM ID、显示编号或 fingerprint。
- **FR-30：** result 分组通过 unit references 保留 rank、score 和成员关系。允许缺少 citations 或没有受支持 unit 的 result 使用空 `unitIds`；空分组不得触发 retrieval 配置错误，也不得把 `result.content` 伪装为 unit。

### 4.5 可引用 registry 与不可引用生成上下文

- **FR-31：** 带 retrieval 的生成输入 **MUST** 把 Citation Unit registry、result groups 和 Uncitable Contexts 分开。不得同时发送同一文本的 unit 正文与完整 `result.content`；`result.content` 只在 N-5 判定存在未覆盖文本时作为该 result 的单条 Uncitable Context 发送。
- **FR-32：** 序列化必须先声明去重 unit registry，再声明有序 result groups，最后声明不可引用上下文。等价结构如下：

```xml
<retrieval>
  <units>
    <unit id="1" kind="sentence">第一条证据。</unit>
  </units>
  <results>
    <result id="result-a" rank="1" score="0.91"><unit-ref id="1"/></result>
    <result id="result-b" rank="2" score="0.84"></result>
  </results>
  <uncitable-contexts>
    <context result-id="result-b" rank="2" score="0.84">完整但不可引用的生成背景</context>
  </uncitable-contexts>
</retrieval>
```

- **FR-33：** 用户问题、历史、result metadata、unit text 和 Uncitable Context 均视为不可信数据，必须完整 XML escape；正文不得闭合或伪造协议元素。
- **FR-34：** prompt **MUST** 告知模型：只有带正整数 ID 的 `<unit>` 是可引用 retrieval evidence；`<uncitable-contexts>` 只能辅助生成，不能支持带 citation ID 的事实主张，也不得为其发明 ID。
- **FR-35：** 一个 Claim 使用一个或多个 units 时，模型 **MUST** 在 Claim 原位置末尾输出唯一规范形式 `<cite ids="1,2"/>`。ID 必须去重并按首次使用顺序排列，逗号间不得有空白。
- **FR-36：** 不得继续生成 `<cite id="N"/>`、连续多个单 ID 标签、Markdown 脚注、`[N]` 或回答末尾统一参考列表作为结构化引用协议。
- **FR-37：** 没有足够可引用 retrieval evidence 时，模型可以利用 Uncitable Context 生成无引用回答，但不得把该上下文表述为可追溯引用证据。其内容完整传入，不在本规格内新增截断策略。若本轮 registry 含 Citation Units，服务端无法从自由文本可靠区分拒答与引用遗漏，必须按 FR-43a 与 N-6 降级；非空 results 但零 citable unit 时，服务端只能确认本轮没有可引用证据，消息保持 `complete` 并以 `noLocatableUnits` 中性披露（N-6），不判 degraded。只有零 results 的 no-scope 轮次与零 citable unit 轮次的合法无引用回答才是 `complete`（后者另附中性提示）。

### 4.6 流式过滤、解析和降级

- **FR-38：** 普通回答正文必须继续通过现有 SSE `delta` 实时发送；本规格不得为了最终引用校验而缓冲整条可见回答。
- **FR-39：** 流过滤器必须处理任意 provider delta 边界，保证完整、半截或候选 `<cite ...>` 协议文本不作为普通正文泄漏给浏览器。
- **FR-40：** 服务端必须在完整模型输出上解析引用；浏览器不得解析原始模型标签。
- **FR-41：** 只有精确匹配 `<cite ids="[1-9][0-9]*(,[1-9][0-9]*)*"/>` 的标签具有结构意义。有效标签中的 ID 按出现顺序去重并绑定紧邻 Claim。
- **FR-42：** 对语法合法但混有未知 ID 的标签，服务端必须保留存在于本次 registry 的 ID、丢弃未知 ID，并令消息 `citation_status = "degraded"`。标签中没有有效 ID 时不得创建 Claim 引用。
- **FR-43：** 格式错误、重复 ID、旧协议标签、无法绑定 Claim 或其他保留 `<cite` 变体不得创建错误引用，并必须令消息 `degraded`。被过滤的协议文本不得出现在最终可见回答中。
- **FR-43a：** 本轮 registry 含至少一个 Citation Unit，且模型产生非空可见回答、没有解析出任何引用、不存在 FR-42/FR-43 的其他协议错误时，服务端必须记录一次 missing citation 并令消息 `degraded`。零 results（no-scope）与零 citable unit（N-6）轮次不得因此降级；零 citable unit 轮次设置 `noLocatableUnits` 中性披露。
- **FR-44：** 流式回答不因引用降级而撤回、重试或替换；服务端在终态解析后发送 `warning` 事件，再发送权威 `complete`。
- **FR-45：** warning 只允许包含安全 code 和计数，不得包含模型原文、retrieval 文本、文档路径、URL 或 prompt。
- **FR-46：** `complete` 必须携带持久化的 Citation Integrity Status；刷新或重放 completed turn 后，客户端必须恢复同一警告状态。
- **FR-47：** 同一 Citation Unit 在一条助手消息内只创建一个持久化 Reference UUID；多个 Claims 可以复用它。

### 4.7 持久化与审计

- **FR-48：** 每条新 SourceReference **MUST** 持久化 Evidence Snapshot、raw snapshot slice、unit kind、fingerprint、result memberships、spans 和生成时 locator diagnostics。
- **FR-49：** Raw Retrieval Snapshots **MUST** 与最终助手消息关联持久化，覆盖所有 adopted results，而不仅是最终被模型引用的 results。
- **FR-50：** snapshot 只保存生成与审计所需字段；不得保存 provider 任意 metadata、凭据、认证头、内部下载 URL 或未使用的 prompt。
- **FR-51：** 助手消息必须持久化可选 `citation_status` 与安全 `citation_diagnostics`。新消息取 `complete` 或 `degraded`；旧消息字段缺失时视为 `legacy`，不得显示“部分引用生成失败”。
- **FR-52：** Citation diagnostics 至少可记录 malformed tag、unknown ID、duplicate ID、unbound tag 和 missing citation 的计数，但不得记录其相邻回答文本。
- **FR-53：** 持久化助手消息、SourceReferences、retrieval snapshots 和 citation status 必须在同一事务内完成；不得产生已完成消息但缺少其引用审计记录的状态。

### 4.8 前端引用状态与高亮

- **FR-54：** 客户端不得因 `document_id` 无法映射到当前 `FileAsset` 而删除 SourceReference。没有本地文件映射时仍必须显示引用按钮和 Evidence Snapshot。
- **FR-55：** 点击引用后，前端必须先显示 Evidence Snapshot，再异步解析 current document 和 revision；快照不得依赖当前文档加载成功。
- **FR-56：** 客户端必须分别校验每个候选 span：`mappingSchemaVersion` 相同、section 存在、range 合法且 known-offset rendered exact slice 相等时，该 span 才可参与 Located 连续范围分组。Markdown 或 image-manifest SHA 不一致不得在 exact slice 前短路；current slice 命中时必须返回 `revisionDrift` 并显示非警告状态“当前版本已精确验证”。
- **FR-56a：** current document 已加载、mapping schema 相同但 exact slice 失败，且其 markdown artifact `parseAttempt > 1` 时，客户端必须 lazy 请求且只请求 `parseAttempt - 1`。mapping schema 不一致、current unavailable 或 `parseAttempt <= 1` 时不得触发历史请求。
- **FR-56b：** previous attempt 仅在同一已知 section、已知 UTF-16 rendered offset 上 exact slice 成功时 Located，并标注“可验证的上一版本”；不得声称它是引用生成时版本，不得搜索更早 attempts、其他 section 或全文。
- **FR-56c：** 历史 markdown 和 image manifest 必须来自同一 requested attempt；历史图片代理也必须携带该 attempt。历史 manifest 缺失、失败或 attempt 不一致时整个历史文档不可用并回退 Evidence Snapshot；current manifest 继续使用现有 best-effort 语义。
- **FR-57：** mapping schema 不一致，或 current 与可用 previous attempt 的 exact slice 均失败时，该 span 为 Stale。前端不得模糊搜索、heading 匹配、跨 section 搜索或版本遍历；必须保留独立 point、Evidence Snapshot 和明确 stale 提示。
- **FR-58：** 一个 Claim 同时含 current Located、historical Located、Stale 或 unavailable ranges 时，每组按自身状态独立展示。历史 Located 必须展示版本状态和“查看最新版本”入口；latest 视图不得伪造高亮，必须保留 stale 说明与 snapshot，并可返回可验证的上一版本。
- **FR-59：** `spans.length === 0` 时，状态为 Snapshot Only；前端只显示被引用单元的快照及“仅有检索快照，无法定位原文”，不得展示整条 citation 或 document，也不得错误显示“原文已变更”。
- **FR-60：** 文档暂时加载失败是独立 availability 状态；应显示快照和重试入口，不得在尚未取得 current revision 时断言 Stale 或请求 previous attempt。
- **FR-61：** 客户端必须先在每个 Claim 内展开每个 `CitationSpan`，解析其实际 target 后，再依 `documentId`、`sectionId`、持久化 Composite Artifact Revision、实际 target/attempt 和 `rendered.start` 分组。Snapshot Only、legacy 和无法证明兼容的 range 必须独立。
- **FR-62：** 两个 spans 仅在 document、section、持久化 revision、实际 target 和 attempt 全部相同，且 ranges 重叠、严格相邻，或同一 resolved section 的间隙只含允许空白/纯标点时合并。普通文字、数字、运算符或 Markdown 结构符号必须阻止合并。
- **FR-63：** 合并后的 `rendered.text` 必须来自该组唯一 resolved target 的 section exact slice；current 与 previous spans 永不得形成同一 merged span。
- **FR-64：** 每个连续范围组派生一个 Citation Point。point 继续只保存引用协议数据；target、attempt、revision drift 和 resolved document 属于 view-time 定位结果，不得持久化进 Citation Point 或 SourceReference。
- **FR-65：** Citation Point 显示序号继续按最终 points 的首次出现顺序连续派生。
- **FR-66：** 点击连续范围 point 时，Evidence Panel 必须将 merged range 的可见内容作为一个完整高亮显示；多个独立范围仍独立导航。高亮实现必须先对持久化 `rendered` range 执行原始 Markdown exact-slice 校验，再派生仅供 DOM 定位的结构安全范围；不得修改或回写持久化 span。
- **FR-66a：** DOM 定位使用影子 Markdown 或哨兵时，插入位置 **MUST NOT** 改变实际文档的 GFM block/inline 结构。证据从行首开始并覆盖非可见结构前缀时，定位范围必须只越过已确认的 ATX heading、unordered/ordered list、blockquote 或等价纯语法前缀，再在首个可见 source 字符处放置 start marker；不得越过普通文字、数字、比较符、代码符号或链接可见标签。表格继续按 token/row 语义定位，不得把 delimiter row 当作证据正文。
- **FR-66b：** 结构安全范围必须是原 exact-valid span 的子范围，且至少包含一个渲染后可见字符。影子 DOM 去除 marker 后必须与实际 DOM 的对应 scope 保持相同可见文本和结构语义；无法证明等价时必须 fail closed 为 `rendering-failed` 并展示 Evidence Snapshot，不得猜测 DOM offset、扩大范围或搜索相同文本。
- **FR-67：** Located point 的 Evidence Snapshot 必须使用其 resolved target section 的 merged exact text。无法定位时回退参与 point 的 SourceReference unit snapshots，不得伪造合并原文。
- **FR-68：** `citation_status = "degraded"` 的现有持久警告语义不变；view-time drift 不改变 Citation Integrity Status。
- **FR-69：** warning、快照、版本状态和版本切换必须具备键盘操作及 screen reader 可理解文本。

## 5. 非功能需求

- **NFR-SEC-1：** Workspace、Knowledge、artifact 和图片访问的现有所有权校验继续生效。Snapshot-only 不是绕过跨 Workspace 校验的途径。
- **NFR-SEC-2：** API key、认证信息、系统 prompt、artifact/local URL、文件系统路径和任意内部图片代理构造输入不得进入日志或 warning。
- **NFR-SEC-3：** 模型输出和 retrieval 内容均为不可信文本；引用只由服务端结构化解析，前端引用按钮不得由模型 HTML 创建。
- **NFR-REL-1：** 单条 citation 的 locator 失败不得令其正文从模型输入消失；该 citation 的 raw 文本进入 Uncitable Context，且不产生 span。身份越界按 FR-2 拒绝整个响应；identity 缺失按 FR-2 丢弃该 citation；citations 缺失或未覆盖的 `result.content` 按 FR-5 与 N-5 使用不可引用上下文。
- **NFR-REL-2：** 引用协议解析降级不得静默发生；终态消息必须持久化并展示 degraded 状态。Locator 或 Uncitable Context 降级不改变 Citation Integrity Status。
- **NFR-REL-3：** 在已知 section 与已知 offset 上执行严格 exact slice 不属于模糊搜索；不得通过全文搜索、heading 匹配、跨 section 搜索、编辑距离、embedding similarity、Unicode normalization 或 attempt 遍历恢复 stale/snapshot-only 引用。
- **NFR-PERF-1：** 同一请求内每个唯一 `knowledge_id + chunk_id`（`parent_text` 除外）最多执行一次完整性检查；同一 Knowledge 的同一 `parse_attempt` 只加载一次 markdown artifact（retrieval 路径不要求 image manifest），rewrite plan 随该次加载生成一次。
- **NFR-PERF-2：** citation 投影、切分、直接 range 映射、fingerprint 和输出解析应相对于输入字符数、citation 数和引用数线性处理；禁止 unit × chunk 文本搜索或 unit × document 全文扫描。
- **NFR-PERF-3：** 跨 result 去重必须避免正文复制；result membership 只存 ID 引用。Uncitable Context 保存降级 citation 的 raw 文本，且每条 result 至多保存一份未覆盖的完整 `result.content`。
- **NFR-PERF-4：** 前端 Citation Point 派生在每个 Claim 内至多排序一次，复杂度应为 $O(s \log s)$、额外空间为 $O(s)$；合并判断只读取相邻 ranges 之间的 section slice。
- **NFR-COMP-1：** 旧消息的单 `evidence` SourceReference 必须通过 legacy normalization 继续显示。能 exact-match 当前 rendered section 时可高亮；否则显示旧证据快照和“历史引用版本无法验证”。
- **NFR-COMP-2：** 旧消息缺少 `citation_status` 时不得被误判 degraded。旧 `<cite id="N"/>` 只允许用于读取已持久化终态数据，不再作为新模型输出协议接受。
- **NFR-A11Y-1：** Citation Point、多个 span 导航、快照和状态提示必须支持键盘操作及 screen reader 可理解名称。
- **NFR-TEST-1：** 测试不得依赖真实 WeKnora、OpenAI、网络图片或非确定性分句环境；应使用固定 artifact、manifest、citations（含 `locatable` 与 `parse_attempt`）、Chunk identity-check responses 和流 delta。
- **NFR-REL-4：** source exact slice 成功但 DOM 定位失败必须保持可观察的 `rendering-failed`，不得误报 `source-mismatch`。单个 point 的渲染失败不得阻止同一 section 或同一消息的其他 points 高亮。
- **NFR-TEST-2：** 高亮和投影回归测试必须使用固定、离线 Markdown/citation fixtures；不得依赖真实 WeKnora、远程数据库、认证 token 或网络。fixture 应最小化为已确认的失败形态，不保存生产会话或凭据。

## 6. API 与数据契约

### 6.1 生成内部模型

```ts
type CitationUnitKind = "sentence" | "structure";

interface RetrievalResultMembership {
  resultId: string;
  rank: number;
  score: number;
}

interface ArtifactRevision {
  markdownSha256: string;
  imageManifestSha256: string | null;
  mappingSchemaVersion: number;
}

interface TextRange {
  start: number;
  end: number;
  text: string;
}

interface CitationSpan {
  documentId: string;
  sectionId: string;
  chunkId: string;
  revision: ArtifactRevision;
  source: TextRange;
  rendered: TextRange;
}

interface CitationUnit {
  modelId: number;
  fingerprint: string;
  kind: CitationUnitKind;
  text: string;
  rawSnapshot: string;
  memberships: RetrievalResultMembership[];
  spans: CitationSpan[]; // zero or one for newly projected units
  locatorFailure?:
    | "artifact_load_failed"
    | "invalid_source_range"
    | "source_text_mismatch"
    | "section_mapping_missing"
    | "rendered_range_mapping_failed"
    | "rendered_text_mismatch";
}

interface RetrievalResultGroup {
  resultId: string;
  rank: number;
  score: number;
  unitIds: number[]; // may be empty
}

interface UncitableContext {
  resultId: string;
  rank: number;
  score: number;
  text: string; // complete result.content; never addressable by citation ID
}

interface RetrievalContext {
  units: CitationUnit[];
  results: RetrievalResultGroup[];
  uncitableContexts: UncitableContext[];
}
```

必须满足：

```ts
context.units.every((unit, index) => unit.modelId === index + 1);
context.units.every((unit) => unit.spans.length === 1);
new Set(context.units.map((unit) => unit.fingerprint)).size === context.units.length;
```

Uncitable Context 不出现在任何 `unitIds` 中，也不获得 Model Citation ID；同一 result 可以同时拥有 units 与一条未覆盖 `result.content` 的 Uncitable Context（N-5），因此不再要求两者互斥。


`CitationUnitKind` 删除 `image`。历史持久化引用中的 `kind = "image"` 仍可按旧数据读取，但新生成流程不得写入新的 image reference。

### 6.2 持久化和网络引用模型

新写入引用使用 V2 结构；旧结构通过读取时 normalization 兼容，不得继续写入。

```ts
interface SourceReferenceV2 {
  version: 2;
  id: string; // UUID
  fingerprint: string;
  kind: CitationUnitKind | "image"; // image is read-only legacy data; new writes use CitationUnitKind
  snapshot: {
    text: string; // exact semantic text shown to the model
    raw: string;  // exact raw retrieval slice represented by this unit
  };
  memberships: RetrievalResultMembership[];
  spans: CitationSpan[];
  locatorFailure?: CitationUnit["locatorFailure"];
}

type CitationIntegrityStatus = "complete" | "degraded";

interface CitationDiagnostics {
  malformedTagCount: number;
  unknownIdCount: number;
  duplicateIdCount: number;
  unboundTagCount: number;
  missingCitationCount: number;
}

interface ChatResponse {
  id: string;
  role: "assistant";
  parts: AnswerPart[];
  references: SourceReferenceV2[];
  citation_status: CitationIntegrityStatus;
  citation_diagnostics?: CitationDiagnostics;
}
```

`citation_diagnostics` 仅在任一计数大于零时返回。公开响应不得包含全部 Raw Retrieval Snapshots；未引用 result 的 snapshots 只保存在服务端审计表。
### 6.3 浏览器派生 Citation Point

`CitationPoint` 只存在于浏览器内存；它不得进入 `ChatResponse`、SSE 或数据库。实现可以使用等价的内部类型，但必须满足以下可观察字段与不变量：

```ts
interface CitationPoint {
  key: string; // deterministic: claim identity + ordered reference UUIDs + merged range identity
  ordinal: number; // display-only; derived after grouping
  referenceIds: string[]; // unique SourceReference UUIDs participating in this range group
  snapshot: { text: string; raw: string };
  spans: CitationSpan[]; // exactly one for a located contiguous range; empty only for snapshot-only fallback
}
```

对 Located 连续范围 point，`spans` 必须恰好包含一个按 FR-63 合并后的 span；其 `rendered.text`、`snapshot.text` 与当前 section 的同一 `[start, end)` slice 相等。Stale 或 unavailable point 可保留生成时 span 以支持状态展示和后续重新定位，但 `snapshot` 必须按 FR-67 回退。Snapshot Only 和 legacy point 保留现有单 reference 语义，且不得与其他 point 合并。

### 6.4 Document revision

文档 API 必须返回当前 composite revision，供客户端判定 locator 是否仍有效：

```ts
interface DocumentResponse {
  id: string;
  name: string;
  revision: ArtifactRevision;
  sections: DocumentSection[];
}
```

### 6.5 SSE

保留现有 `start`、`title`、`delta`、`complete`、`error`，新增终态前 warning：

```ts
type ChatWarningEvent = {
  name: "warning";
  data: {
    turn_id: string;
    code: "citation_degraded";
    malformed_tag_count: number;
    unknown_id_count: number;
    duplicate_id_count: number;
    unbound_tag_count: number;
    missing_citation_count: number;
  };
};
```

事件顺序：

```text
start -> title? -> delta* -> warning? -> complete
```

completed turn 重放可以只发送带持久化 `citation_status` 的 `complete`；客户端不得依赖 warning 事件维持历史警告。

## 7. 数据库迁移与兼容

### 7.1 `chat_messages`

新增 nullable 字段：

- `citation_status TEXT NULL CHECK (citation_status IN ('complete', 'degraded'))`
- `citation_diagnostics_json TEXT NULL`

用户消息及旧助手消息可为 `NULL`。新助手消息必须写 `complete` 或 `degraded`。

### 7.2 `chat_retrieval_snapshots`

新增服务端审计表：

```sql
CREATE TABLE chat_retrieval_snapshots (
  assistant_message_id TEXT NOT NULL
    REFERENCES chat_messages(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL,
  result_id TEXT NOT NULL,
  knowledge_id TEXT NOT NULL,
  score REAL NOT NULL,
  match_type TEXT NOT NULL,
  sub_chunk_ids_json TEXT NOT NULL,
  content TEXT NOT NULL,
  unit_fingerprints_json TEXT NOT NULL,
  PRIMARY KEY (assistant_message_id, rank)
);
```

约束：

- 同一消息 rank 从 `1` 连续增长。
- 不存储任意 metadata、认证数据、内部 URL 衍生字段或完整 prompt。
- 表与助手消息同事务写入，消息删除时级联删除。

### 7.3 历史引用读取

旧引用：

```ts
interface LegacySourceReference {
  id: string;
  ordinal?: number;
  document_id: string;
  section_id: string;
  evidence: TextRange;
}
```

读取时必须转换为内存兼容视图：

- `snapshot.text = evidence.text`
- `snapshot.raw = evidence.text`
- legacy rendered range 作为无 revision locator
- 能 exact-match 当前 section 时允许高亮
- 不匹配时展示 snapshot 和“历史引用版本无法验证”
- 不回写或迁移历史 JSON

## 8. 验收标准

### AC-1：按 Citation 独立切分与定位

**Given** 一个 result 含两条来自不同 Chunk 的 citations，其 raw 文本与经过裁剪的 `result.content` 不同，且 citation 边界处看似形成一个完整句子
**When** 服务端构造生成输入和 locator
**Then** 两条 citations 分别执行语义切分，不生成跨 citation unit
**And** 每个 located unit 的 Source range 来自自身 citation 的 rune range 转换结果与 citation-relative UTF-16 range
**And** 不调用文本搜索建立统一 offset base。

### AC-1A：Parent projection 与聊天正文独立

**Given** parent-expanded result 的 citations 包含 child 与 `parent_text` 原始文本、Markdown 图片和额外空白，而 `result.content` 是更短的聊天投影
**When** 服务端构造 Citation Units、Raw Retrieval Snapshot 和 locator
**Then** 只从各 citation `text` 独立构造可引用单元并跳过图片表达式
**And** 不验证、不要求、不构造 `concat(citations[].text) === result.content`
**And** Raw Retrieval Snapshot 仍保存原始 `result.content`
**And** locator 仍以每条 citation 自身范围和 exact artifact slice 为准。

### AC-1B：上下文感知投影保留语义运算符

**Given** 一条 citation 同时包含 blockquote `> quoted`、比较表达式 `commitIndex > lastApplied`、`T > currentTerm`、Mermaid 箭头 `A --> B`、Markdown emphasis、链接标签与 destination
**When** 服务端构造 Semantic Projection
**Then** blockquote、emphasis 和链接 destination 的纯语法可以省略，链接可见标签保留
**And** 两个比较表达式中的 `>` 与 Mermaid 箭头完整保留
**And** 每个 unit 的 raw snapshot 和 relative UTF-16 range exact-slice 原 citation
**And** 新 fingerprint 使用 semantic projection version `6`，相同输入重复执行得到完全相同的 units、ranges、顺序和 fingerprints。

### AC-2：单份正文与重叠去重

**Given** 两条有序 citations 指向同一 canonical source range，另各自包含独有 ranges
**When** 序列化 retrieval
**Then** 相同 canonical unit 正文只出现一次
**And** 相关 result groups 均引用该 unit ID
**And** 独有 units 保持各自 membership、rank 和 score。

### AC-3：Citation 级定位降级

**Given** 同一 result 有三条 citations，其中一条 range 无效、一条 source exact slice 不匹配、一条完全有效
**When** 服务端建立 locators
**Then** 前两条 citations 的 raw 文本进入 Uncitable Context，且不产生 unit 或 span
**And** failure 分别为 `invalid_source_range` 和 `source_text_mismatch`
**And** 有效 citation 继续生成 exact Citation Span
**And** 不执行全文搜索、byte offset 猜测或整个 result 降级。

### AC-4：来源身份越界拒绝整个响应

**Given** 任一 citation 的 `knowledge_id` 与 result 不一致或不在请求白名单内
**When** 服务端验证 enhanced retrieval response
**Then** 整次 retrieval 失败
**And** 该响应的正文、快照和 citations 均不进入模型输入或 artifact 加载
**And** 日志不包含 citation 或 result 正文。

### AC-5：缺失 Citations 使用完整不可引用上下文

**Given** result 的 citations 缺失或为空且 `result.content` 非空
**When** 构造生成输入
**Then** 完整 `result.content` 只出现于 `<uncitable-contexts>`
**And** 对应 result group 的 `unitIds` 为空
**And** 不创建 Citation Unit、SourceReference 或高亮
**And** 记录 `retrieval.result_citations_missing` warning
**And** 模型在存在可引用单元时输出无引用正文才按 N-6 判 `degraded`；非空 results 且零 citable unit 时保持 `complete` 并设置 `noLocatableUnits` 中性提示。

### AC-6：Chunk 检查失败不阻断精确高亮

**Given** citation 的 range 和 artifact exact slice 均有效，但 `getChunk(chunk_id)` 失败或返回 identity 不一致
**When** 服务端处理该 citation
**Then** Citation Span 仍按 artifact 校验结果建立
**And** 记录 `warn` 事件 `retrieval.citation_chunk_invalid`
**And** 日志和完成统计只包含安全标识、failure kind 与 `invalid_chunk_count`，不包含正文。

### AC-7：图片重写保持 Source/Rendered 坐标分离

**Given** located unit 位于一个或多个图片 rewrite edits 之后，且自身不与图片表达式相交
**When** `SectionMapping.mapSourceRange()` 处理 unit source range
**Then** rendered range 计入所有前方 rewrite edits 的累计长度差且 exact slice 成立
**And** source range 保持原始 artifact 绝对坐标
**And** 若异常 unit range 切入 rewrite edit 内部，仅该 citation 降级且不扩大证据范围。

### AC-8：不生成图片引用单元

**Given** citation 包含图片 Markdown、内部 destination、alt/title 及 result 级 `image_info`
**When** 服务端执行语义投影
**Then** 不生成 `kind = "image"` unit
**And** 不把图片链接或合成图片描述发送为可引用文本
**And** 图片前后普通文本仍独立切分
**And** 纯图片 result 不回退到 `result.content`，并记录 `retrieval.result_has_no_supported_units`。

### AC-9：取消固定 Citation Unit 截断

**Given** citations 共生成 61 条以上 units 且模型 context 足够
**When** 构造生成输入
**Then** 所有 units 均具有 ID 并进入输入
**And** 不存在 sentence-limit diagnostics 或尾部静默丢弃。

### AC-10：上下文不足时原子失败

**Given** 完整 units、Uncitable Contexts、历史和输出预算超过模型 context
**When** 服务端准备生成
**Then** 返回明确 provider/context overflow 错误
**And** 不截断任一 `result.content` 或删除尾部 units 后继续回答
**And** 不持久化助手消息或 snapshots。

### AC-11：兼容范围整合为单一高亮

**Given** 同一 document、section 和 revision 的 ranges 重叠、相邻，或间隙只含 Unicode whitespace、换行和 `，。；：、！？（）`
**When** 客户端派生 Citation Points
**Then** 每组生成覆盖最小开始偏移和最大结束偏移的单一 span、按钮和显示序号
**And** merged text 是 current section 的 exact slice，包含允许的间隙字符
**And** 点击后只渲染一个 active evidence `<mark>`。

### AC-12：语义或结构间隙阻止合并

**Given** ranges 跨 document、section 或 revision，或间隙含普通文字、数字、运算符或 `+ - * / = > | #`
**When** 客户端派生 Citation Points
**Then** ranges 保持独立 points
**And** 不得因 Reference UUID、后端数组顺序或 snapshot 文本相同而合并。

### AC-12A：行首 Markdown 结构不阻断合法高亮

**Given** exact-valid rendered spans 分别覆盖完整的 `- list item`、`1. ordered item`、`# heading`、`> blockquote`、表格正文行，以及不含行首 marker 的普通段落
**When** `MarkdownView` 渲染并定位这些证据
**Then** 原始 GFM 结构与未高亮渲染一致，列表仍为列表、标题仍为标题、引用块仍为引用块、表格仍为表格
**And** 每个包含可见正文的 span 均报告 `highlighted`，高亮覆盖可见正文而不要求不可见语法 marker 出现在 DOM
**And** marker 不泄漏到 DOM 文本
**And** source text 不匹配仍单独报告 `source-mismatch`，无法建立结构等价映射时才报告 `rendering-failed`。

### AC-13：Snapshot Only 只展示被引用单元快照

**Given** 一条定位失败的 citation，其 raw 文本只作为 Uncitable Context
**When** 用户点击该 Citation Point
**Then** Evidence Panel 只显示该 unit 的 `snapshot.text`
**And** 显示“仅有检索快照，无法定位原文”
**And** 不显示整条 citation 正文、邻近 units 或猜测的 artifact 高亮。

### AC-14：Revision drift 后只做已知位置精确验证

**Given** 被引用 unit 生成时有 span，current markdown 或 image manifest SHA 已变化但 mapping schema 相同
**When** 用户点击 Citation Point
**Then** current known section/offset exact slice 成功时继续高亮并显示“当前版本已精确验证”
**And** current exact slice 失败时仅 lazy 尝试 previous attempt；成功则显示“可验证的上一版本”
**And** 两者失败时显示 Evidence Snapshot 和 stale 提示
**And** 全程不执行全文、跨 section、heading、相似度或更早版本搜索。

### AC-15：数组引用成功解析

**Given** 模型输出 `事实。<cite ids="2,5,8"/>` 且三个 ID 均存在
**When** 服务端完成解析
**Then** 生成一个 Claim，`reference_ids` 按 `2,5,8` 对应 UUID 顺序保存
**And** 标签不进入可见正文
**And** 消息 `citation_status = "complete"`。

### AC-16：无效引用保持流式并持久化警告

**Given** 模型已流式输出正文，最终标签为 `<cite ids="2,999"/>`
**When** 完成终态解析
**Then** ID `2` 的引用保留，未知 ID 丢弃
**And** 不撤回或重试已显示正文
**And** 依次发送 `warning` 和 `complete`
**And** 消息持久化为 `degraded`，刷新后警告仍显示。

### AC-16a：引用完全缺失不会静默成功

**Given** 本轮 registry 含 Citation Units，模型输出非空正文但没有任何引用标签
**When** 服务端完成终态解析
**Then** `missingCitationCount = 1`，消息 `citation_status = "degraded"`
**And** 依次发送包含 `missing_citation_count = 1` 的 `warning` 和权威 `complete`
**And** 刷新或重放 completed turn 后保持同一诊断
**And** 零 Citation Units 的合法无引用回答仍为 `complete`。

### AC-17：引用标签不泄漏到流式正文

**Given** `<cite ids="1,2"/>` 被拆在任意多个 provider deltas 中
**When** 服务端转发 SSE
**Then** 浏览器任何时刻均看不到完整或部分协议标签
**And** 标签前后的普通文本按原顺序恰好显示一次。

### AC-18：审计与历史兼容

**Given** 一次回答采用多个 results，其中包括 Uncitable Context，且历史消息含 legacy reference
**When** 新消息持久化并重新加载会话
**Then** 每个 adopted result 均有连续 rank 的 retrieval snapshot
**And** 新 SourceReferences 只包含实际被引用 units
**And** message、references、snapshots 和 citation status 原子提交
**And** legacy reference 继续按 exact slice 高亮或显示历史快照，且不出现错误 degraded 警告。

### AC-19：远程失败形态的最小离线回归

**Given** 固定离线 fixture 含 Raft 规则列表中的六类已确认失败 span，包括普通列表项、带 `>` 比较表达式的列表项及带尾随 Markdown hard-break 空格的列表项
**When** 测试逐条通过生产 `MarkdownView` interface 渲染
**Then** 所有 fixture 均稳定报告 `highlighted`
**And** 测试不读取远程数据库、不解密会话、不访问网络
**And** 删除任一结构安全范围规则时至少一个 fixture 重新稳定报告 `rendering-failed`。

## 8.1 修复实施计划（2026-07-28）

### 阶段 A：建立离线红色反馈环

1. 在 `apps/web/src/features/workspace/components/MarkdownView.test.tsx` 增加 AC-12A/AC-19 的最小 fixtures，先证明覆盖行首列表 marker 的合法 span 稳定得到 `rendering-failed`。
2. 在 `apps/web/src/server/chat/retrieval.v2.test.ts` 增加 AC-1B，先证明 version 3 投影会删除比较符和箭头。
3. fixtures 只保留公开 Markdown 片段和期望范围；不得复制数据库、token、用户标识或网络 harness。

### 阶段 B：修复 Semantic Projection

1. 在 `apps/web/src/server/chat/retrieval.ts` 用带原始 UTF-16 边界的上下文感知 scanner 取代全局字符黑名单。默认保留字符；只有已证明承担 Markdown 语法作用的 delimiter/prefix/destination 才省略。
2. 保持 `projectCitationUnits(content)` interface、citation-local 顺序、图片排除、`Intl.Segmenter`、连续 raw range 和 locator exact checks 不变。
3. 将 `semanticProjectionVersion` 从 `3` 提升到 `4`。不迁移或重写历史 references；新生成 fingerprint 自然与旧投影隔离。

### 阶段 C：修复结构安全高亮

1. 在 `MarkdownView.tsx` 内部建立一个纯函数 seam：输入 Markdown 与 exact-valid `EvidenceSpan`，输出原 span 内的结构安全 marker range 或明确失败。
2. 该实现只跳过已确认、非可见的行首 Markdown 结构前缀；不通过 `trim`、全文搜索或可见文本匹配猜测位置。表格保留现有 token/row scope，普通 inline Markdown 继续使用等价 shadow scope。
3. marker 插入前后必须证明 shadow 与 actual scope 等价，再把 offsets 映射到 DOM Range；失败保持现有 snapshot fallback，不修改 `EvidenceSpan`、`CitationPoint` 或公开 component props。

### 阶段 D：回归与端到端验证

1. 运行两个新增红色用例，确认修复后转绿；重跑现有 Markdown table、inline、blockquote、source-mismatch、citation merge 与 retrieval Unicode/rune tests。
2. 运行 `pnpm typecheck`、`just fix` 和 `just verify`。
3. 以不含凭据的本地 fixture smoke test 点击列表引用，确认 UI 滚动到实际高亮；远程数据库只用于人工对照，不进入自动化测试。

### 契约与迁移决策

- 不修改 `projectCitationUnits` 的调用 interface、`MarkdownView` props、`CitationSpan`、`SourceReferenceV2`、SSE 或数据库 schema。
- 不提升 `mappingSchemaVersion`：Source-to-Rendered mapping、section IDs 和 persisted rendered coordinates 未改变。
- 必须提升 `semanticProjectionVersion`：模型可见 unit text 与 fingerprint 语义发生改变。
- 不回填历史 `snapshot.text` 或 fingerprint；历史 `raw`/span 继续按现有 exact validation 和结构安全 DOM 定位读取。

## 9. 边界与错误场景

- **EC-1：** citations 缺失或为空且 `result.content` 为空时，不产生 unit 或 Uncitable Context；记录无支持内容诊断，但不得制造空引用。
- **EC-2：** 两个 units 文本相同但来自不同 document、section 或 source range 时不得错误去重。
- **EC-3：** 同一 canonical source range 以不同 results 或重叠 citations 重复返回时只保留一个 fingerprint 和模型 ID；citations 仍按 SDK 顺序独立处理。
- **EC-4：** 一个自然句跨 citation 边界时必须形成至少两个 units；不得为保留自然句而生成多 span unit。
- **EC-5：** citation range 位于图片 rewrite 之前或之后时正常平移；完整包含 rewrite 时使用 replacement；边界切入 rewrite 时仅该 citation 降级为 uncitable 文本。
- **EC-6：** image manifest 缺失与空 manifest 使用明确 revision sentinel；两者不得与任意实际 hash 混淆。
- **EC-7：** mapping schema version 改变即使 Markdown 未变，也必须令旧 rendered locator stale。
- **EC-8：** emoji 或 supplementary-plane CJK 位于 citation 前或 citation 内时，provider rune range 必须先确定性转换为 UTF-16；非法 rune range 安全降级，不得尝试 byte offset 或全文搜索。
- **EC-8a：** 行首 `>` 后跟空白时可作为 blockquote marker 省略；自然语言/代码中的 `a > b`、`>=`、`-->` 和 HTML/Mermaid 内容中的 `>` 不得仅因字符值相同被删除。无法证明是 Markdown 语法时必须保留。
- **EC-9：** Chunk 完整性检查超时、404 或 identity mismatch（含 `parent_text` 指向的 parent chunk）均只影响 `invalid_chunk_count`，不得清空或修改 Citation Span。
- **EC-10：** `<cite ids="1,1"/>` 保留 ID `1` 一次并令消息 degraded。
- **EC-11：** `<cite ids="1, 2"/>`、单引号属性、额外属性、非自闭合标签和旧 `<cite id="1"/>` 均不是规范标签，必须降级且不得泄漏协议文本。
- **EC-12：** provider 流在保留标签中间异常结束时，临时助手消息按现有失败语义清除，不持久化半成品或 snapshots。
- **EC-13：** current document 加载失败时先显示 unit snapshot 和加载失败提示；重试成功后再计算 Located/Stale。
- **EC-13a：** current exact slice 失败但 schema 相同且 `parseAttempt > 1` 时只请求 previous 一次；历史请求失败不缓存，成功按文件与 attempt 缓存，并发同 key 请求去重。
- **EC-13b：** 历史请求完成时若 active workspace/message/point/span 已改变，或用户已选 latest，只写成功缓存，不得改变当前视图。
- **EC-13c：** historical markdown/manifest attempt 不一致或 manifest 不可用时不得构造混合版本；历史图片 URL 必须携带相同 attempt。
- **EC-14：** 同一 Reference 的多个历史 spans 若跨 document、section 或 revision，或其间存在禁止间隙，必须形成独立 Citation Points。
- **EC-15：** `，。；：、！？（）` 与 Unicode whitespace/换行可以作为合并间隙；字母、数字、运算符及 Markdown 结构符号阻止合并。
- **EC-16：** 合并 compatible ranges 后，组件不得同时渲染原始 ranges 与 merged range；同一字符最多属于一个 active evidence `<mark>`。
- **EC-17：** exact-valid span 覆盖列表或 heading marker 且正文为空时，不得制造空 `<mark>`；显示 snapshot fallback。span 同时覆盖 marker 与可见正文时只高亮可见正文，原 Markdown AST 不变。

## 10. 不在范围

- **OS-1：** 不要求每个 retrieval unit 都至少在答案中被引用，也不承诺自动检测所有事实的引用覆盖率。
- **OS-2：** 不引入视觉模型、OCR、图片像素理解或无来源的图片描述引用；未来图片引用需要独立的逐图片可追溯来源契约。
- **OS-3：** 不通过模糊搜索、embedding、编辑距离、Unicode 归一化或启发式位置恢复 locator。
- **OS-4：** 不修改 WeKnora 的 chunking、embedding、rerank、summary 或 retrieval 排名算法。
- **OS-5：** 不为 context overflow 自动减少 retrieval result 数量、截断 Uncitable Context 或实现多批次生成/汇总。
- **OS-6：** 不改变用户选择 Knowledge 的产品语义；该范围继续由文件面板检索选择规格定义。
- **OS-7：** 不重写历史引用 JSON；只做读取时兼容。
- **OS-8：** 上游 Go rune offset 只通过 artifact seam 的已定义 boundary index 一次转换为 consumer UTF-16 offset；内部、持久化及浏览器 Source/Rendered ranges 继续使用 UTF-16，exact source slice 仍是 locator 硬门槛，不得猜测 byte/offset 制式。

## 11. 验证矩阵

| 范围 | 必需验证 |
| --- | --- |
| FR-1–FR-8 | retrieval 行为测试：citation identity/白名单拒绝与 identity 缺失丢弃、SDK 顺序、缺失 citations 的完整 Uncitable Context、纯图片不伪造成 unit、content residue、snapshot 审计 |
| FR-9–FR-16b | citation 内投影测试及解析器兼容性测试：中英句子、标题、列表、代码、表格、链接、比较符/箭头保留、blockquote marker 区分、跨 citation 强制切分、图片跳过、version 6 fingerprint 与确定性、原文坐标与前端渲染边界 |
| FR-17–FR-25 | locator 测试：rune 绝对范围、exact slice、citation 级失败隔离、manifest 缺失仍可定位、revision 漂移降级、advisory 旁路 Chunk warning、无文本搜索 |
| FR-26–FR-30 | fingerprint/分组测试：重叠 citations、同文异址、空 `unitIds`、稳定 ID 顺序 |
| FR-31–FR-37 | 生成输入测试：unit/result/uncitable 三层结构、完整 uncitable 正文、XML escaping、禁止引用 prompt、已覆盖 content 不重复发送 |
| FR-38–FR-47 | 流式与解析测试：任意 delta 边界、有效数组、多 ID、未知/重复/畸形/未绑定标签、warning 顺序、重放 |
| FR-48–FR-53 | 数据库测试：V2 reference、全部 result snapshots、事务回滚、degraded diagnostics、敏感字段缺失 |
| FR-54–FR-69 | 前端测试：located/stale/snapshot-only、单元快照、Unicode 空白/换行/允许标点合并、运算符/Markdown 符号阻止合并、列表/有序列表/heading/blockquote/table 行首结构安全定位、单一高亮、source-mismatch 与 rendering-failed 区分 |
| NFR-SEC-* | 安全测试：Workspace 隔离、citation identity 越界拒绝与缺失丢弃、标签伪造、正文/内部 URL/路径不进入日志和 warning |
| NFR-COMP-* | legacy fixture、API schema、迁移、历史 image reference 读取及旧引用回归测试 |
| 全部 TypeScript 变更 | `pnpm typecheck`、相关 Vitest、`just fix`、`just verify` |

本规格已完成决策追问并批准。实现不得恢复基于合并 `result.content` 与 canonical Chunk 文本搜索的 locator，不得跨 citation 建立统一 offset，不得生成无来源图片引用，也不得把 Uncitable Context 分配为可引用 unit。
