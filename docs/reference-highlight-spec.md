# 检索上下文完整可引用与版本化高亮协议规格

- **状态：** Approved
- **作者：** Codex
- **日期：** 2026-07-25
- **审阅者：** 项目维护者
- **适用范围：** `apps/web`、`@sjtu-knowledge/weknora-sdk`
- **相关规格：** [`retrieval-image-rewrite-spec.md`](./retrieval-image-rewrite-spec.md)、[`assistant-markdown-streaming-spec.md`](./assistant-markdown-streaming-spec.md)、[`file-pane-retrieval-selection-spec.md`](./file-pane-retrieval-selection-spec.md)、[`workspace-isolation-boundaries.md`](./workspace-isolation-boundaries.md)

## 1. 目标、优先级与成功标准

本规格重构检索上下文、模型引用和前端高亮之间的协议，解决以下已确认问题：

1. 当前生成请求同时发送完整 retrieved chunks 和最多 60 条 evidence sentences，同一正文被重复占用上下文。
2. canonical Chunk、artifact、section 或 rendered range 映射失败时，结果仍对 LLM 可见，但不能引用。
3. 分句器跳过无终止标点文本、纯图片行和其他非自然语言结构；第 61 条及之后的句子也不能引用。
4. 前端找不到本地文件映射或原文范围不再匹配时会丢失或弱化引用，无法持续展示模型生成时实际使用的证据。
5. 当前 `<cite id="N"/>` 协议不能原子表达一个 Claim 的多条证据，非法引用会被静默忽略。

本规格确立以下最高优先级不变量：

> 只有已经分配模型引用 ID 的语义内容才能进入带检索的生成输入；所有进入输入的 retrieval 语义内容均可被模型寻址和引用。精确原文高亮是受版本约束的增强能力，不是引用存在的前提。

成功必须同时满足：

- WeKnora 返回的每个合法 Workspace 内 retrieval result 均完整进入本次生成语义上下文。
- 每个 result 的全部语义内容均由一个或多个 citation units 无损覆盖。
- 正文只序列化一次；不得再同时发送 chunk 正文和 evidence 正文。
- 模型按实际使用引用，不强迫未使用的 retrieval unit 出现在答案中。
- 无 canonical locator 的引用仍能展示检索时快照；禁止静默丢弃。
- 原文或渲染版本变化时展示快照及明确状态，禁止通过模糊搜索猜测高亮位置。
- 实时流式回答保持不变；引用解析降级必须可见、可持久化、可在刷新后恢复。

### 1.1 规格优先级

本规格取代 `reference-highlight-spec.md` 的所有旧版本。发生冲突时，本规格还覆盖：

- `retrieval-image-rewrite-spec.md` 中“不可映射结果不可引用”“纯图片不产生证据”“对外契约不得变化”的相关条款；
- `assistant-markdown-streaming-spec.md` 中“SSE、`SourceReference` 和持久化契约不得变化”的相关条款。

未被本规格明确修订的 Workspace 隔离、Markdown 安全、图片代理、流式加载态、取消和超时要求继续有效。

## 2. 术语

- **Retrieval Result**：WeKnora enhanced retrieval 返回的一个有序结果，至少包含 `id`、`knowledge_id`、`content`、`score`、`match_type` 和 `sub_chunk_id`。
- **Raw Retrieval Snapshot**：本次生成采用的 result 原始文本及最小来源元数据。它用于审计，不直接作为模型协议结构。
- **Semantic Projection**：从 `result.content` 确定性派生的模型可读内容。它保留全部可读文本、代码、表格值、链接标签和安全图片元数据，但可删除纯格式标记及内部 URL。
- **Citation Unit**：Semantic Projection 中模型可独立引用的最小单元。优先是自然语言句子；无法形成句子的内容使用结构块。
- **Sentence Unit**：通过 sentence segmentation 得到的自然语言 Citation Unit。
- **Structure Unit**：标题、无终止标点短语、列表项、代码块、表格行或单元格、图片等非自然语言 Citation Unit。
- **Model Citation ID**：一次生成请求内从 `1` 连续分配的短整数，仅供模型输出引用标签。
- **Citation Fingerprint**：服务端计算的稳定 SHA-256 身份，用于去重、持久化和诊断；模型不输出该值。
- **Canonical Locator**：把 Citation Unit 对齐到一个或多个 canonical source/rendered ranges 的可选定位信息。
- **Citation Span**：一个连续 canonical range，同时保存 Source Markdown 坐标、Rendered Section Markdown 坐标及生成时 revision。
- **Composite Artifact Revision**：`markdown.sha256 + image_manifest.sha256-or-missing + mapping_schema_version` 的版本化组合。
- **Evidence Snapshot**：Citation Unit 在生成时发送给模型的语义文本。引用无论是否可定位都必须保存该文本。
- **Located**：引用存在 locator，且所有 span 与当前 composite revision 和 rendered exact slice 一致。
- **Stale**：引用生成时存在 locator，但当前 revision 或 exact slice 已不一致。可进一步呈现为部分失效或全部失效。
- **Snapshot Only**：引用生成时从未建立可信 locator，只能展示 Evidence Snapshot。
- **Citation Integrity Status**：助手消息级状态，取 `complete` 或 `degraded`；它描述模型输出引用协议是否完整合法，不描述原文版本状态。
- **Citation Point**：浏览器从一个 Claim 的已解析 references 派生的临时展示与导航对象。一个 point 表示一个连续的可验证 rendered 范围组，可能聚合多个 Citation Units；它不是持久化实体，也不与单个 Citation Unit 一一对应。

## 3. 端到端流程

1. 服务端校验 Session、Workspace 和用户选择的 enabled Knowledge 范围。
2. 服务端调用 enhanced retrieval 并按上游顺序采用所有合法范围内 results。
3. 服务端为每个 result 保存 Raw Retrieval Snapshot，并从 `result.content` 构造 Semantic Projection。
4. 服务端先对 Semantic Projection 做“句子优先、结构块兜底”的完整覆盖切分。
5. 服务端加载 canonical chunks 和文档 artifacts，使用同一规范化规则将每个 Citation Unit 尝试对齐到零个、一个或多个 Citation Spans。
6. 服务端计算 stable fingerprint；跨 results 指向相同 canonical unit 的正文只保留一次，同时保存 result membership、排名和分数。
7. 服务端按首次出现顺序分配短 Model Citation ID，并生成单份、分组的 retrieval input。
8. LLM 流式回答，在 Claim 原位置输出 `<cite ids="1,2"/>`。
9. 服务端流过滤器不得把完整或部分保留标签暴露给浏览器；普通回答文本继续实时输出。
10. 模型结束后，服务端解析完整文本。有效 ID 生成持久化 `SourceReference`；未知或格式错误引用令消息进入 `degraded`，但不撤回已流式展示的回答。
11. 服务端持久化助手消息、引用、retrieval snapshots、Citation Integrity Status 和安全诊断计数，再发送 warning（如有）及 `complete`。
12. 前端加载 Claim 的结构化 references，验证 locator 和 current revision，按连续 rendered ranges 派生 Citation Points；点击后选择单一合并高亮、stale 快照或 snapshot-only 快照。

## 4. 功能需求

### 4.1 Retrieval 采用与上下文完整性

- **FR-1：** 服务端 **MUST** 只检索当前 Workspace 内、`parseStatus = "completed"` 且 `enableStatus = "enabled"`，并经请求范围校验的 Knowledge。
- **FR-2：** 服务端 **MUST** 按上游顺序采用 enhanced retrieval 返回的每个合法范围内 result；不得因 canonical chunk、artifact、section、rewrite 或 locator 失败而删除 result。
- **FR-3：** 范围外 result **MUST NOT** 进入生成输入、snapshot、引用解析或 artifact 加载。范围外返回是 provider contract violation，必须记录无内容诊断并令该次 retrieval 失败。
- **FR-4：** `result.content` 是构造 Semantic Projection 的权威输入；`matched_content` 不得替代正文。
- **FR-5：** 每个 adopted result **MUST** 保存 Raw Retrieval Snapshot，至少包含 result ID、Knowledge ID、rank、score、match type、去重后的 sub-chunk IDs 和原始 `content`。
- **FR-6：** 检索层 **MUST** 证明每个 result 的 Semantic Projection 被 Citation Units 完整覆盖；按 unit 原始覆盖范围和顺序重组后必须得到同一 Semantic Projection，不得遗漏、重复或重排任何非空语义内容。
- **FR-7：** Citation 层 **MUST NOT** 使用固定句数、固定字符数或“可定位性”截断 adopted results。若完整输入超过生成模型上下文预算，系统必须在生成前或由 provider 返回明确的 context overflow 错误；不得静默删除尾部 result 或 unit 后继续回答。
- **FR-8：** 无 Knowledge 的闲聊路径允许没有 retrieval units；一旦存在 adopted retrieval result，生成输入不得同时存在无 ID 的 retrieval 正文。

### 4.2 语义规范化与完整覆盖切分

- **FR-9：** 系统 **MUST** 先基于 `result.content` 构造 Citation Units，再尝试 canonical 对齐。canonical 映射成功与否不得改变 unit 的文本、边界、顺序或 ID 分配基础。
- **FR-10：** 自然语言内容 **MUST** 使用 `Intl.Segmenter(["zh-CN", "en"], { granularity: "sentence" })` 或行为等价且确定性的分句器；常见英文称谓缩写不得错误拆开。
- **FR-11：** 分句后未覆盖的非空语义内容 **MUST** 以最小合理 Structure Unit 兜底。标题、无句号短语、列表项、代码行/块、表格值和图片不得因为“不像句子”而被跳过。
- **FR-12：** Markdown 语法可规范化，但语义内容不得丢失：
  - 普通文本、代码文本、表格单元格值、链接可见标签必须保留；
  - emphasis、heading marker、list marker 等纯格式符号可以不发送；
  - 内部图片代理 URL、artifact/local URL 和纯格式 URL 不得发送给模型；
  - 原始文本仍保留在 Raw Retrieval Snapshot 中。
- **FR-13：** 图片语法的边界不得被句子切分器切开。纯图片或包含图片的未覆盖部分必须形成 `kind = "image"` 的 Structure Unit。
- **FR-14：** 图片 unit 的模型文本只允许包含可用的 alt、title、filename，以及 `image_info` 中安全解析出的 allowlisted 文本描述。无描述时必须明确表示“image without description”；不得暗示文本模型看过图片像素。
- **FR-15：** `image_info` 解析失败、字段类型不符或包含内部 URL 时必须忽略对应字段，不得令整个 result 丢失。
- **FR-16：** 规范化与切分必须是版本化、确定性的；同一规则版本和同一 input 必须产生相同 unit 文本、顺序和 raw coverage。

### 4.3 Canonical 对齐、版本和范围

- **FR-17：** 普通 result **MUST** 加载 `result.id` 对应 canonical Chunk；`direct_load` result **MUST** 按首次出现顺序加载去重后的 `[result.id, ...result.sub_chunk_id]`。
- **FR-18：** canonical Chunk 必须通过 Knowledge 白名单、Chunk ID、Knowledge ID、source range 和 exact source slice 校验。`chunk.content_hash` 应参与生成时一致性诊断。
- **FR-19：** Citation Unit 与 canonical chunks 的对齐 **MUST** 在相同 Semantic Projection 规则下执行 exact alignment；禁止 HTML entity 猜测、Unicode 模糊归一化、编辑距离、全文模糊搜索或相似度匹配。
- **FR-20：** 一个 unit 可以对齐到零个、一个或多个 Citation Spans。`direct_load` 聚合句跨 sub-chunks 或 sections 时必须保留为一个自然 unit，并使用 `spans[]` 表达多个范围；不得为满足单范围模型而强制把自然句切成残片。
- **FR-21：** 每个 span **MUST** 同时保存：
  - Source Markdown 的绝对 UTF-16 `[start, end)` 和 exact text；
  - Rendered Section Markdown 的 section-relative UTF-16 `[start, end)` 和 exact text；
  - document/section identity；
  - composite artifact revision；
  - canonical chunk ID 和可用的 `content_hash`。
- **FR-22：** Source 到 Rendered 的映射 **MUST** 复用文档展示使用的同一有序 Rewrite Edit 集合。URL 重写或图片删除导致的长度变化只能由该 mapping 计算，不得手工偏移或文本搜索。
- **FR-23：** Composite Artifact Revision **MUST** 包含 markdown artifact `sha256`、image manifest `sha256`（缺失使用明确 sentinel）和 `mapping_schema_version`。任何参与 rendered output 的映射规则变化必须提升 schema version。
- **FR-24：** 无法 exact align 的 unit 保持可引用，但 `spans = []`，生成时定位语义为 Snapshot Only。映射失败原因必须保存为安全枚举，不得包含正文或 URL。
- **FR-25：** locator 建立失败 **MUST NOT** 修改发送给模型的 Citation Unit 文本，也不得把该文本另行作为无 ID chunk 再发送。

### 4.4 去重、fingerprint 和模型 ID

- **FR-26：** 跨 results 指向相同 canonical evidence 的 unit **MUST** 只序列化一次。去重后的 unit 必须保存全部 result memberships、最高 score 及首次 rank。
- **FR-27：** 位于不同文档、不同 revision 或不同 source ranges 的同文句子不得仅按文本去重。Snapshot-only units 默认必须包含 Knowledge/result source identity，避免跨来源错误合并。
- **FR-28：** Citation Fingerprint **MUST** 使用带版本域分隔的确定性 SHA-256 输入计算，至少包含 unit kind、Semantic Projection 版本、semantic text、按顺序排列的 canonical span identities/revisions；snapshot-only unit 还必须包含 Knowledge/result source identity。
- **FR-29：** Model Citation ID **MUST** 在去重后按首次 result rank、unit 首次出现顺序，从 `1` 连续分配。它不得持久化为引用主键、DOM ID、显示编号或 fingerprint。
- **FR-30：** result 分组必须通过 unit references 保留其完整成员关系、rank 和 score；同一正文不得为恢复分组而重复序列化。

### 4.5 单份生成输入

- **FR-31：** 带 retrieval 的生成输入 **MUST** 只包含一份 Citation Unit 正文。旧 `<retrieved_chunks>` 正文与独立 `<evidence>` 正文协议必须删除。
- **FR-32：** 序列化必须先声明去重 unit registry，再声明有序 result groups 对 unit IDs 的引用。等价结构如下：

```xml
<retrieval>
  <units>
    <unit id="1" kind="sentence">第一条证据。</unit>
    <unit id="2" kind="image">Image: waterfall diagram; image without description.</unit>
  </units>
  <results>
    <result id="result-a" rank="1" score="0.91"><unit-ref id="1"/><unit-ref id="2"/></result>
    <result id="result-b" rank="2" score="0.84"><unit-ref id="1"/></result>
  </results>
</retrieval>
```

- **FR-33：** 用户问题、历史、result metadata 和 unit text 均视为不可信数据，必须使用安全结构化序列化或完整 XML escaping；正文不得闭合或伪造协议元素。
- **FR-34：** prompt **MUST** 告知模型：所有 `<unit>` 都是可引用 retrieval 内容；只引用回答实际使用的 unit；不得为了覆盖全部 units 而生成无关引用。
- **FR-35：** 一个 Claim 使用一个或多个 units 时，模型 **MUST** 在 Claim 原位置末尾输出唯一规范形式 `<cite ids="1,2"/>`。ID 必须是去重、按首次使用顺序排列的正整数，逗号间不得有空白，不得重复。
- **FR-36：** 不得继续生成 `<cite id="N"/>`、连续多个单 ID 标签、Markdown 脚注、`[N]` 或回答末尾统一参考列表作为结构化引用协议。
- **FR-37：** 没有足够 retrieval evidence 时，模型应明确说明证据不足，不得伪造 unit ID。

### 4.6 流式过滤、解析和降级

- **FR-38：** 普通回答正文必须继续通过现有 SSE `delta` 实时发送；本规格不得为了最终引用校验而缓冲整条可见回答。
- **FR-39：** 流过滤器必须处理任意 provider delta 边界，保证完整、半截或候选 `<cite ...>` 协议文本不作为普通正文泄漏给浏览器。
- **FR-40：** 服务端必须在完整模型输出上解析引用；浏览器不得解析原始模型标签。
- **FR-41：** 只有精确匹配 `<cite ids="[1-9][0-9]*(,[1-9][0-9]*)*"/>` 的标签具有结构意义。有效标签中的 ID 按出现顺序去重并绑定紧邻 Claim。
- **FR-42：** 对语法合法但混有未知 ID 的标签，服务端必须保留存在于本次 registry 的 ID、丢弃未知 ID，并令消息 `citation_status = "degraded"`。标签中没有有效 ID 时不得创建 Claim 引用。
- **FR-43：** 格式错误、重复 ID、旧协议标签、无法绑定 Claim 或其他保留 `<cite` 变体不得创建错误引用，并必须令消息 `degraded`。被过滤的协议文本不得出现在最终可见回答中。
- **FR-44：** 流式回答不因引用降级而撤回、重试或替换；服务端在终态解析后发送 `warning` 事件，再发送权威 `complete`。
- **FR-45：** warning 只允许包含安全 code 和计数，不得包含模型原文、retrieval 文本、文档路径、URL 或 prompt。
- **FR-46：** `complete` 必须携带持久化的 Citation Integrity Status；刷新或重放 completed turn 后，客户端必须恢复同一警告状态。
- **FR-47：** 同一 Citation Unit 在一条助手消息内只创建一个持久化 Reference UUID；多个 Claims 可以复用它。

### 4.7 持久化与审计

- **FR-48：** 每条新 SourceReference **MUST** 持久化 Evidence Snapshot、raw snapshot slice、unit kind、fingerprint、result memberships、spans 和生成时 locator diagnostics。
- **FR-49：** Raw Retrieval Snapshots **MUST** 与最终助手消息关联持久化，覆盖所有 adopted results，而不仅是最终被模型引用的 results。
- **FR-50：** snapshot 只保存生成与审计所需字段；不得保存 provider 任意 metadata、凭据、认证头、内部下载 URL 或未使用的 prompt。
- **FR-51：** 助手消息必须持久化可选 `citation_status` 与安全 `citation_diagnostics`。新消息取 `complete` 或 `degraded`；旧消息字段缺失时视为 `legacy`，不得显示“部分引用生成失败”。
- **FR-52：** Citation diagnostics 至少可记录 malformed tag、unknown ID、duplicate ID 和 unbound tag 的计数，但不得记录其相邻回答文本。
- **FR-53：** 持久化助手消息、SourceReferences、retrieval snapshots 和 citation status 必须在同一事务内完成；不得产生已完成消息但缺少其引用审计记录的状态。

### 4.8 前端引用状态与高亮

- **FR-54：** 客户端不得因 `document_id` 无法映射到当前 `FileAsset` 而删除 SourceReference。没有本地文件映射时仍必须显示引用按钮和 Evidence Snapshot。
- **FR-55：** 点击引用后，前端必须先显示 Evidence Snapshot，再异步解析 current document 和 revision；快照不得依赖当前文档加载成功。
- **FR-56：** 客户端必须分别校验每个候选 span：当前 Composite Artifact Revision 完全相同、section 存在、range 合法且 rendered exact slice 相等时，该 span 才可参与 Located 连续范围分组。合并后的 point 必须只高亮其单一 merged span。
- **FR-57：** 候选 span 的 revision 或 exact slice 不一致时，该 span 为 Stale。前端不得在新版原文中模糊搜索或将它与 Located span 合并；必须为其保留独立 point，并展示 Evidence Snapshot 和“原文或渲染版本已变更，无法精确定位引用”。
- **FR-58：** 一个 Claim 同时含 Located、Stale 或 unavailable ranges 时，每个 range group 必须按自身状态独立展示；Located groups 可合并并高亮，其他 groups 显示各自回退快照。UI 必须明确显示“部分原文定位已失效”，不得让一个失效 range 阻止其他有效连续 ranges 合并。
- **FR-59：** `spans.length === 0` 时，状态为 Snapshot Only；前端显示“仅有检索快照，无法定位原文”，不得错误显示“原文已变更”。
- **FR-60：** 文档暂时加载失败是独立的 availability 状态；应显示快照和重试入口，不得在尚未取得 current revision 时断言 Stale 或 Snapshot Only。客户端可先合并无需 section 内容即可证明的重叠或严格相邻 ranges；纯空白间隔 ranges 必须等 current section 加载并验证后才能合并，加载成功后必须重新派生 points 和显示序号。
- **FR-61：** 客户端必须先在每个 Claim 内展开 `reference_ids` 对应的每个 `CitationSpan`，再依 `documentId`、`sectionId`、完整 Composite Artifact Revision 和 `rendered.start` 升序分组。`spans = []` 的 Snapshot Only reference、legacy reference 和任何无法与另一个 range 证明连续的 range 必须各自保留为独立 Citation Point。
- **FR-62：** 两个已排序 spans 仅在 `documentId`、`sectionId` 和完整 Composite Artifact Revision 全部相同，且其 rendered ranges 重叠、严格相邻，或两者之间的当前 section Markdown slice 仅由 Unicode whitespace 构成时，才属于同一连续范围组。跨文档、跨 section、跨 revision、含非空白间隔的 ranges 必须分组；不得按 Model Citation ID、后端数组相邻性、文本相似性或 snapshot 文本推断连续性。
- **FR-63：** 同一连续范围组内的 overlaps、相邻 ranges 和纯空白间隔 ranges 必须并为覆盖其最小开始偏移与最大结束偏移的单一 `CitationSpan`。合并 span 必须保留生成时的 document、section、revision 和 exact rendered text；不得在其间插入或省略原文。
- **FR-64：** 每个连续范围组派生一个 Citation Point。point 必须包含参与该组的去重 Reference UUIDs，并使用能够区分同一 Reference UUID 落入不同范围组的确定性临时 key；不得再以单独 `referenceIds` 数组作为唯一 key。一个 reference 的多个不连续 spans 可以出现在多个 points；这不改变其持久化 Reference UUID 或服务端数据。
- **FR-65：** Citation Point 的显示序号必须按一个 Claim 中最终 points 的首次出现顺序、再按 Claim 在消息中的顺序，从 `1` 连续派生。连续引用整合后，正文只显示一个按钮和一个显示序号；不得展示被合并的多个显示序号或 Model Citation IDs。
- **FR-66：** 点击连续范围 point 时，Evidence Panel 必须将合并 range 作为一个完整高亮显示，不提供对其原始 component spans 的逐段导航。多个独立范围 points 仍按其各自范围独立导航；不得因某个 reference 的另一 range 形成跨文档或跨 section 导航。
- **FR-67：** Located 连续范围 point 的 Evidence Snapshot 必须使用当前 section Markdown 中合并 rendered range 的 exact text，与高亮完全一致。文档尚未加载、不可用、revision 不一致或 exact slice 校验失败时，必须回退为参与该 point 的去重 SourceReference snapshots 按 reference 首次出现顺序拼接的文本；不得模糊搜索或伪造合并原文。
- **FR-68：** `citation_status = "degraded"` 的消息必须在正文附近持续显示“部分引用生成失败”的非阻塞警告；该警告不得只作为临时 toast。
- **FR-69：** warning、快照及定位状态必须具备可访问文本；不得只以颜色、图标或 hover 表达。

## 5. 非功能需求

- **NFR-SEC-1：** Workspace、Knowledge、artifact 和图片访问的现有所有权校验继续生效。Snapshot-only 不是绕过跨 Workspace 校验的途径。
- **NFR-SEC-2：** API key、认证信息、系统 prompt、artifact/local URL、文件系统路径和任意内部图片代理构造输入不得进入日志或 warning。
- **NFR-SEC-3：** 模型输出和 retrieval 内容均为不可信文本；引用只由服务端结构化解析，前端引用按钮不得由模型 HTML 创建。
- **NFR-REL-1：** 任何 locator 失败都不得令合法 adopted result 从模型输入消失；它只能改变引用的定位能力和安全诊断。
- **NFR-REL-2：** 任何引用解析降级都不得静默发生；终态消息必须持久化并展示 degraded 状态。
- **NFR-REL-3：** 不得使用 current document 模糊搜索来恢复 stale 或 snapshot-only 引用。
- **NFR-PERF-1：** 同一请求内每个 canonical Chunk 最多加载一次；同一 Knowledge 的 markdown artifact、image manifest 和 rewrite plan 各最多加载一次。
- **NFR-PERF-2：** 规范化、切分、exact alignment、fingerprint 和输出解析应相对于输入字符数、chunk 数和引用数线性处理；禁止 unit × document 全文扫描。
- **NFR-PERF-3：** 跨 result 去重必须避免正文复制；result membership 只存 ID 引用。
- **NFR-PERF-4：** 前端 Citation Point 派生在每个 Claim 内至多排序一次，复杂度应为 $O(s \log s)$、额外空间为 $O(s)$，其中 $s$ 为该 Claim 的 span 数；合并判断只允许读取两个 range 之间的 section slice，禁止为每对 ranges 扫描整份文档。
- **NFR-COMP-1：** 旧消息的单 `evidence` SourceReference 必须通过 legacy normalization 继续显示。能 exact-match 当前 rendered section 时可高亮；否则显示旧证据快照和“历史引用版本无法验证”。
- **NFR-COMP-2：** 旧消息缺少 `citation_status` 时不得被误判 degraded。旧 `<cite id="N"/>` 只允许用于读取已持久化终态数据，不再作为新模型输出协议接受。
- **NFR-A11Y-1：** Citation Point、多个 span 导航、快照和状态提示必须支持键盘操作及 screen reader 可理解名称。
- **NFR-TEST-1：** 测试不得依赖真实 WeKnora、OpenAI、网络图片或非确定性分句环境；应使用固定 artifact、manifest、chunks 和流 delta。

## 6. API 与数据契约

### 6.1 生成内部模型

```ts
type CitationUnitKind = "sentence" | "structure" | "image";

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
  chunkContentHash?: string;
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
  spans: CitationSpan[];
  locatorFailure?:
    | "chunk_load_failed"
    | "artifact_load_failed"
    | "invalid_source_range"
    | "source_text_mismatch"
    | "section_mapping_missing"
    | "rendered_range_mapping_failed"
    | "rendered_text_mismatch"
    | "exact_alignment_failed";
}

interface RetrievalResultGroup {
  resultId: string;
  rank: number;
  score: number;
  unitIds: number[];
}

interface RetrievalContext {
  units: CitationUnit[];
  results: RetrievalResultGroup[];
}
```

必须满足：

```ts
context.units.every((unit, index) => unit.modelId === index + 1);
new Set(context.units.map((unit) => unit.fingerprint)).size === context.units.length;
context.results.every((result) => result.unitIds.length > 0);
```

### 6.2 持久化和网络引用模型

新写入引用使用 V2 结构；旧结构通过读取时 normalization 兼容，不得继续写入。

```ts
interface SourceReferenceV2 {
  version: 2;
  id: string; // UUID
  fingerprint: string;
  kind: CitationUnitKind;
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

### AC-1：每个 result 的语义内容全部可引用

**Given** retrieval 返回自然语言、无句号标题、列表项、代码和表格混合内容
**When** 服务端构造生成输入
**Then** 每个非空语义 token 均由 sentence 或 structure unit 覆盖
**And** 每个 unit 有连续短 ID
**And** 输入中不存在不带 ID 的 retrieval 正文。

### AC-2：单份正文与重叠去重

**Given** 两个有序 results 包含同一个 canonical 句子及各自独有句子
**When** 序列化 retrieval
**Then** 公共句子正文只出现一次
**And** 两个 result groups 均引用该 unit ID
**And** 独有句子保持各自 membership、rank 和 score。

### AC-3：取消 60 句 citation 截断

**Given** adopted results 共生成 61 条以上 units 且模型 context 足够
**When** 构造生成输入
**Then** 所有 units 均具有 ID 并进入输入
**And** 不存在 sentence-limit diagnostics 或尾部静默丢弃。

### AC-4：上下文不足时原子失败

**Given** 完整 units、历史和输出预算超过模型 context
**When** 服务端准备生成
**Then** 返回明确 provider/context overflow 错误
**And** 不通过删除尾部 units 生成不完整回答
**And** 不持久化助手消息或 snapshots。

### AC-5：无法 canonical 对齐仍可引用

**Given** result 内容合法但 canonical chunk 缺失或 exact alignment 失败
**When** 模型引用其 unit
**Then** 创建带 snapshot、fingerprint 和 `spans = []` 的 SourceReferenceV2
**And** 点击引用显示 Snapshot Only 提示
**And** 该 result 内容只在输入中出现一次。

### AC-6：连续引用整合为单一高亮

**Given** 一个 Claim 的三个 SourceReferences 指向同一 document、section 和 composite revision，ranges 分别为 `0–20`、`20–42`、`42–65`
**When** 客户端派生 Citation Points
**Then** 只生成一个包含三个 Reference UUIDs 的 point
**And** 该 point 只含 `0–65` 的合并 span、一个正文引用按钮和一个显示序号
**And** 点击后 Evidence Panel 显示该段 current section 原文并只高亮 `0–65` 一次。

### AC-7：重叠与纯空白间隔连续引用整合

**Given** 同一 document、section 和 revision 的 ranges 为 `0–30`、`24–51`、`51–61`，或为 `0–20` 与 `23–44` 且 `20–23` 的 section Markdown 是空白
**When** 客户端派生 Citation Points
**Then** 每组生成覆盖最小开始偏移和最大结束偏移的单一高亮
**And** 不重复展示重叠文本、生成重叠 `<mark>`，或保留被合并的多个引用按钮。

### AC-8：不连续或不兼容范围不合并

**Given** 一个 Claim 包含跨 document、跨 section、跨 composite revision、含非空白间隔或 Snapshot Only 的 SourceReferences
**When** 客户端派生 Citation Points
**Then** 每个不可证明连续的范围保持独立 point
**And** 不得因 Reference UUID、后端数组顺序或相同 snapshot 文本而跨边界合并
**And** 同一 Reference UUID 的两个不连续 ranges 具有不同 point key 并可独立点击。

### AC-9：合并快照回退与重编号

**Given** 消息原有显示 points `1`、`2`、`3`、`4`，其中后三个合并为一个连续范围
**When** 文档已验证后用户点击合并 point
**Then** 正文显示 points `1`、`2`，且第二个 point 的 snapshot 等于当前 section 中合并 range 的 exact text
**And** 若文档不可用、revision 不一致或 exact slice 失效，则第二个 point 显示参与 references 的有序 snapshot 拼接文本，且不显示伪造的合并原文。

### AC-10：原文变化时不猜测定位

**Given** 被引用 unit 生成时有 spans，但当前 markdown 或 image manifest hash 已变化
**When** 用户点击其 Citation Point
**Then** 显示 Evidence Snapshot 和 stale 提示
**And** 不在新版文档中按文本模糊搜索
**And** 不高亮潜在错误位置。

### AC-11：部分 span 失效

**Given** 非连续 Citation Points 中至少一个 range revision/exact slice 有效，至少一个失效
**When** 用户点击有效 point
**Then** 有效 range 正确高亮
**And** 失效 point 显示其 Evidence Snapshot 和定位状态
**And** UI 明示部分原文定位失效。

### AC-12：纯图片 result 可见且可引用

**Given** result 仅包含 Markdown 图片，具有 alt/filename 但没有可信图像描述
**When** 构造输入
**Then** 生成一个 image structure unit
**And** unit 包含安全 alt/filename 和“image without description”
**And** 不包含 local URL、内部代理 URL或虚构视觉描述。

### AC-13：数组引用成功解析

**Given** 模型输出 `事实。<cite ids="2,5,8"/>` 且三个 ID 均存在
**When** 服务端完成解析
**Then** 生成一个 Claim，`reference_ids` 按 `2,5,8` 对应 UUID 顺序保存
**And** 标签不进入可见正文
**And** 消息 `citation_status = "complete"`。

### AC-14：无效引用保持流式并持久化警告

**Given** 模型已流式输出正文，最终标签为 `<cite ids="2,999"/>`
**When** 完成终态解析
**Then** ID `2` 的引用保留，未知 ID 丢弃
**And** 不撤回或重试已显示正文
**And** 依次发送 `warning` 和 `complete`
**And** 消息持久化为 `degraded`
**And** 页面刷新后警告仍显示。

### AC-15：引用标签不泄漏到流式正文

**Given** `<cite ids="1,2"/>` 被拆在任意多个 provider deltas 中
**When** 服务端转发 SSE
**Then** 浏览器任何时刻均看不到完整或部分协议标签
**And** 标签前后的普通文本按原顺序恰好显示一次。

### AC-16：找不到本地文件仍保留引用

**Given** SourceReference 的 document 不在当前 FileAsset 列表中
**When** 映射历史消息
**Then** Citation Point 仍显示
**And** 点击后至少显示 Evidence Snapshot 和不可定位/不可用状态
**And** 不静默过滤 reference。

### AC-17：审计快照完整且事务一致

**Given** 一次回答采用三个 results，但只引用其中一个
**When** 助手消息持久化完成
**Then** `chat_retrieval_snapshots` 存在三个连续 rank 记录
**And** SourceReferences 只包含实际被引用 units
**And** message、references、snapshots 和 citation status 要么全部提交，要么全部回滚。

### AC-18：旧引用兼容

**Given** 历史消息含旧 `{ document_id, section_id, evidence }` 引用且没有 citation status
**When** 加载会话
**Then** 引用仍显示且不出现 degraded 警告
**And** exact slice 一致时可高亮
**And** 不一致时显示旧 evidence snapshot 和历史版本无法验证提示。

## 9. 边界与错误场景

- **EC-1：** result 内容为空或规范化后无语义内容时，retrieval contract 不完整；不得生成空 result group，应令 retrieval 失败并记录无内容诊断。
- **EC-2：** 两个 snapshot-only units 文本相同但来自不同 Knowledge 时不得错误去重。
- **EC-3：** 同一 canonical span 以不同 results 重复返回时只保留一个 fingerprint 和模型 ID。
- **EC-4：** 一个 unit 跨 Markdown section 时允许多个 spans；UI 不得假设单 section。
- **EC-5：** 图片 rewrite replacement 为空时，raw snapshot 保留原图片语法；模型 unit 使用安全图片元数据；locator 可包含被删除 source span 和空 rendered range。
- **EC-6：** image manifest 缺失与空 manifest 使用明确 revision sentinel；两者不得与任意实际 hash 混淆。
- **EC-7：** mapping schema version 改变即使 Markdown 未变，也必须令旧 rendered locator stale。
- **EC-8：** `<cite ids="1,1"/>` 保留 ID `1` 一次并令消息 degraded。
- **EC-9：** `<cite ids="1, 2"/>`、单引号属性、额外属性、非自闭合标签和旧 `<cite id="1"/>` 均不是规范标签，必须降级且不得泄漏协议文本。
- **EC-10：** 引用标签位于答案开头、独立汇总区或没有可绑定 Claim 时不得回绑整个段落。
- **EC-11：** provider 流在保留标签中间异常结束时，临时助手消息按现有失败语义清除，不持久化半成品或 snapshots。
- **EC-12：** current document 加载失败时先显示 snapshot 和加载失败提示；重试成功后再计算 Located/Stale。
- **EC-13：** 同一 Reference 的多个 spans 若跨 document、section 或 revision，或其间存在非空白文本，必须形成独立 Citation Points；不得以该 Reference 的单一 UUID 强制生成一个多 span point。
- **EC-14：** 用户复制回答正文时，不得复制 warning、引用按钮可访问文本或 Evidence Snapshot 面板内容。
- **EC-15：** 两个 ranges 仅以 Unicode whitespace 分隔时可合并；任何标点、字母、数字、Markdown 语法字符或其他非 whitespace 字符均阻止合并。
- **EC-16：** 合并连续 ranges 后，组件不得同时渲染原始 ranges 与合并 range；同一字符最多属于一个 active evidence `<mark>`。

## 10. 不在范围

- **OS-1：** 不要求每个 retrieval unit 都至少在答案中被引用。
- **OS-2：** 不承诺自动判断回答中的每个外部事实是否都带引用；claim-level 事实覆盖检测需独立规格。
- **OS-3：** 不引入视觉模型、OCR 服务或图片像素理解；本规格只使用已有安全文本元数据。
- **OS-4：** 不通过模糊搜索、embedding、编辑距离或启发式位置恢复 stale/snapshot-only 高亮。
- **OS-5：** 不修改 WeKnora 的 chunking、embedding、rerank、summary 或 retrieval 排名算法。
- **OS-6：** 不为 context overflow 自动减少 retrieval result 数量，也不实现多批次生成/汇总。
- **OS-7：** 不改变用户选择 Knowledge 的产品语义；该范围继续由文件面板检索选择规格定义。
- **OS-8：** 不重写历史引用 JSON；只做读取时兼容。

## 11. 验证矩阵

| 范围 | 必需验证 |
| --- | --- |
| FR-1–FR-8 | retrieval 行为测试：全量采用、范围外拒绝、完整覆盖、无 citation 截断、overflow 原子失败 |
| FR-9–FR-16 | 规范化/切分单元测试：中英句子、标题、列表、代码、表格、链接、纯图片、无描述图片、coverage invariant |
| FR-17–FR-25 | artifact 映射测试：普通 chunk、direct-load、多 span、跨 section、图片 rewrite、hash/revision、exact alignment 失败 |
| FR-26–FR-30 | fingerprint 与去重测试：跨 result 重叠、同文异址、snapshot-only 同文异源、稳定 ID 顺序 |
| FR-31–FR-37 | 生成输入测试：正文单份、result membership、XML escaping、数组标签 prompt、无旧双份正文 |
| FR-38–FR-47 | 流式与解析测试：任意 delta 边界、有效数组、多 ID、未知/重复/畸形/未绑定标签、warning 顺序、重放 |
| FR-48–FR-53 | 数据库测试：V2 reference、全部 result snapshots、事务回滚、degraded diagnostics、敏感字段缺失 |
| FR-54–FR-69 | 前端测试：located、stale、partial stale、snapshot-only、document unavailable、无 FileAsset、持久警告、重叠/相邻/纯空白连续合并、跨文档/section/revision与非空白分离、同一 reference 的不连续 ranges、合并快照回退、最终 point 重编号与单一高亮 |
| NFR-SEC-* | 安全测试：Workspace 隔离、标签伪造、内部 URL/路径/正文不进入日志和 warning |
| NFR-COMP-* | legacy fixture、API schema、迁移、历史消息和旧引用回归测试 |
| 全部 TypeScript 变更 | `pnpm typecheck`、相关 Vitest、`just fix`、`just verify` |

本规格已完成决策追问并批准。实现不得恢复旧的“双份正文 + 最多 60 个可引用句子 + 映射失败静默不可引用”路径。
