# 文件面板多文档检索选择规格

- 状态：In Review
- 作者：Codex
- 日期：2026-07-23
- 审阅者：项目维护者
- 适用范围：`apps/web`
- 相关文档：[`reference-highlight-spec.md`](./reference-highlight-spec.md)、[`workspace-isolation-boundaries.md`](./workspace-isolation-boundaries.md)

## 1. 现状与修订结论

当前文件面板把 `WorkspaceState.selectedFileId` 同时用于文件行高亮和右侧原文预览。它是一个全局单值，不能表达多个检索文件。聊天请求只有 `message`；服务端会列出 Workspace 内全部 `completed + enabled` 文件，然后同时向 `search.retrieve()` 发送 `knowledge_base_ids` 和 `knowledge_ids`。

目标模型如下：

| 能力 | 目标结论 |
| --- | --- |
| 检索选择 | 每个持久化 `FileAsset` 自身保存独立布尔选择状态，可随时 toggle，可同时选择零个、一个或多个文件 |
| 默认值 | 每次文件首次进入当前页面目录时默认选中；因此初次加载默认全部选中 |
| 原文预览 | 与检索选择解耦；继续最多打开一个文件，但该全局状态只表示 preview，不表示 retrieval scope |
| 浏览器请求 | 使用 `knowledge_ids: string[]` 发送本次选中且可检索文件的 WeKnora Knowledge ID 快照 |
| 应用检索 | 所有应用侧检索调用只能使用 Knowledge ID；不得再设置 `knowledge_base_id` 或 `knowledge_base_ids` |
| 服务端授权 | 仍以 Session 所属 Workspace 的最新目录校验每个 Knowledge ID 的归属和可检索状态 |
| SDK | `KnowledgeRetrieveInput.knowledge_ids` 已支持多个 ID，无需修改 SDK 公共 API |
| 持久化 | 文件选择是 Workspace 页面内存状态，不写入 Session、消息、引用、localStorage 或数据库 |

本规格取代本文档上一版“全局单文档选择”的设计。本文档中“选择”一律表示文件自身的检索选择；单文件原文展示称为“预览”。

## 2. 背景与目标

用户需要在文件面板直接控制下一次知识检索包含哪些文件。选择不是“当前打开哪一个文件”的全局状态，而是每个文件是否参与检索的独立状态。默认应保持当前产品体验：初次进入 Workspace 时，所有文件都处于选中状态，其中满足 `completed + enabled` 的文件参与检索。用户可以取消任意文件，也可以重新选中；多个选中文件必须一次作为多个 Knowledge ID 传给 SDK。

应用不应继续使用 KB 作为检索范围。KB 只负责目录分组、上传目标和资源管理，不再参与聊天检索输入。无论用户保持默认全选、只选一部分还是只选一个文件，应用都必须把精确 Knowledge ID 列表传给 `search.retrieve()`，并且不得附带 KB ID 扩大或改变范围。

成功标准：默认状态下，新客户端发送当前目录中所有“选中且可检索”文件的 Knowledge ID；用户 toggle 后，下一次请求精确反映每个文件状态；空选择不调用 retrieval SDK；任何应用侧 retrieval SDK 调用均不包含 KB 范围字段；服务端拒绝过期、跨 Workspace 或不可检索 ID，且上游越界结果不能形成证据或引用。

## 3. 术语与状态模型

### 3.1 术语

- **文件选择状态（Retrieval selection）**：持久化文件条目自身的布尔状态，表示该文件在满足可检索条件时是否进入下一次检索范围。
- **选中文件（Selected file）**：`retrievalSelected = true` 的 `FileAsset`。
- **可检索文件（Retrievable file）**：属于 Session Workspace，且服务端最新目录中 `parseStatus = "completed"`、`enableStatus = "enabled"` 的文件 Knowledge。
- **有效检索选择（Effective retrieval selection）**：发送快照中同时满足“已选中”和“可检索”的文件集合。
- **预览文件（Preview file）**：右侧原文面板当前展示的至多一个文件；它不改变任何文件的检索选择状态。
- **默认全选（Default all-selected）**：持久化文件首次加入页面目录时，其 `retrievalSelected` 初始化为 `true`。这不是一个“全选”全局 sentinel。
- **发送快照（Submission snapshot）**：发送开始时从活动 Workspace 读取并冻结的 `knowledge_ids` 数组；发送后的 toggle 只影响下一次请求。
- **应用侧检索调用（Application retrieval call）**：`apps/*` 对 WeKnora `search.retrieve()`、`search.knowledge()` 或其他知识搜索 API 的调用。SDK 包本身保留通用 KB 参数不等于应用可以使用这些参数。

### 3.2 状态所有权

```ts
interface FileAsset {
  // Existing fields omitted.
  id: FileId;
  backendDocumentId?: string;
  parseStatus: ParseStatus;
  enableStatus: string;
  retrievalSelected: boolean;
}

interface WorkspaceState {
  // Existing fields omitted.
  previewFileId: FileId | null;
}
```

核心约束：

```ts
// Per-file retrieval state; any cardinality is valid.
const selected = workspace.files.filter((file) => file.retrievalSelected);

// Independent single-file preview state.
const preview = workspace.files.find((file) => file.id === state.previewFileId);
```

现有 `selectedFileId` **MUST** 被重命名或等价地收窄为仅表示 preview 的字段；实现不得继续从它推导 retrieval scope。推荐名称为 `previewFileId`，避免维护者重新耦合两种语义。

### 3.3 文件状态与检索资格

| 文件状态 | `retrievalSelected` 默认值 | 用户可 toggle | 本次可进入 `knowledge_ids` |
| --- | --- | --- | --- |
| `completed + enabled` | `true` | 是 | 选中时是 |
| `pending / processing / finalizing` | `true` | 是 | 否；完成且启用后的下一次发送自动具备资格 |
| `completed + disabled` | `true` | 是 | 否；启用后的下一次发送自动具备资格 |
| `failed / cancelled` | `true` | 是 | 否；恢复为 ready 前不进入请求 |
| 临时上传行、尚无 Knowledge ID | N/A | 否 | 否 |

非 ready 文件保持可 toggle，是为了使选择真正属于文件，而不是属于某次状态筛选。UI 必须同时展示“已选择”和“当前不可检索”两个独立事实，不能把 checked 误写成“本次一定会检索”。

### 3.4 状态转换

| 事件 | 文件选择结果 | 预览结果 |
| --- | --- | --- |
| 初次加载 Workspace 目录 | 每个持久化文件为 `true` | 无预览 |
| toggle 文件 A | 只反转 A；其他文件不变 | 不变 |
| 点击文件 A 主体 | 所有选择不变 | 打开 A |
| 点击引用到文件 B | 所有选择不变 | 打开 B 并激活引用 |
| 搜索、折叠 KB、切换文件/会话标签或 Session | 所有选择不变 | 不变 |
| 同一 Workspace 刷新目录 | 已存在文件按 ID保留选择；新文件默认 `true`；删除文件随条目移除 | 预览文件消失时清除预览和 active reference |
| 文件状态变化 | 选择值不变 | 不变 |
| 成功切换 Workspace | 新加载文件默认 `true` | 清除旧预览和 active reference |
| Workspace 切换失败 | 原 Workspace 的选择全部保留 | 原预览保留 |
| 页面刷新或重新挂载 | 新目录文件重新默认 `true` | 无预览 |

## 4. 端到端流程

1. 目录加载时，客户端为每个首次出现的持久化文件设置 `retrievalSelected = true`；刷新时按文件 ID保留已有条目的选择。
2. 文件行提供独立的检索 checkbox/switch。用户触发它时只 toggle 该文件，不加载原文、不修改其他文件。
3. 文件行主体继续用于打开原文；引用点击继续用于打开并定位证据。二者都不改变检索 checkbox。
4. 用户发送消息时，控制器按当前目录顺序扫描活动 Workspace 文件，选择 `retrievalSelected = true` 且客户端当前判断为 `completed + enabled` 的条目，并读取 `backendDocumentId`。
5. 控制器去重并冻结 ID 数组，通过 `{ message, knowledge_ids }` 发送。新客户端即使数组为空也必须显式发送该字段。
6. 消息路由校验数组，授权持久化 Session 所属 Workspace，并把数组显式传给 `ChatService`。
7. 服务端从 Session Workspace 的最新目录构造可检索 ID 白名单，验证请求数组中的每个 ID。
8. 非空且全部合法时，服务端调用 `search.retrieve()`，只传 `knowledge_ids`；不得传任何 KB 范围字段。
9. 空数组时，服务端不调用 retrieval SDK，进入现有 `no_scope` 无证据生成路径。
10. 服务端按同一允许 ID 集合过滤上游结果，再执行现有查询理解、证据回溯、句子化、回答生成、引用净化与持久化流程。

## 5. 功能需求

### 5.1 文件级选择与界面

- **FR-1**：每个持久化 `FileAsset` **MUST** 拥有独立 `retrievalSelected: boolean`；实现 **MUST NOT** 使用单个全局 ID、单个全局布尔值或“除外集合”作为文件选择的权威状态。
- **FR-2**：文件首次进入页面目录时，`retrievalSelected` **MUST** 初始化为 `true`，不论其当前解析或启用状态。
- **FR-3**：每个持久化文件行 **MUST** 提供独立 checkbox 或语义等价的 toggle 控件；每次触发只反转该文件状态，支持零选、单选和多选。
- **FR-4**：toggle **MUST** 可在任何文件解析状态下操作；临时上传行在获得持久化 Knowledge ID 前 **MUST NOT** 显示可用的检索 toggle。
- **FR-5**：toggle 文件 **MUST NOT** 自动打开/关闭原文、修改预览文件、修改 active reference 或改变其他文件状态。
- **FR-6**：点击文件行主体 **MUST** 继续打开该文件原文，但 **MUST NOT** 改变任何 `retrievalSelected`。
- **FR-7**：点击引用 **MUST** 继续打开对应文件并激活引用，但 **MUST NOT** 自动选中、取消或独占该文件的检索状态。
- **FR-8**：UI **MUST** 对每个文件分别展示 checked/unchecked 状态；非 ready 文件被选中时还必须显示其当前不可检索状态，不得仅凭 checked 宣称它会进入本次请求。
- **FR-9**：检索 toggle **MUST** 具有包含文件名和动作的可访问名称，并使用原生 checkbox checked 状态或等价的 `aria-checked`；文件主体预览按钮必须具有独立可访问名称。

### 5.2 选择生命周期

- **FR-10**：同一 Workspace 目录刷新时，客户端 **MUST** 按稳定文件 ID保留仍存在文件的 `retrievalSelected`；不得因 parse/status 字段更新重置用户选择。
- **FR-11**：刷新后新增的持久化文件 **MUST** 默认选中；已删除文件的选择随文件条目一起删除，不保留 tombstone。
- **FR-12**：搜索过滤、KB 折叠、文件/会话标签切换和同一 Workspace 内 Session 切换 **MUST NOT** 改变文件选择。
- **FR-13**：成功切换 Workspace、页面刷新或控制器重新创建时，新加载目录 **MUST** 重新默认全选；失败的 Workspace 切换必须保留原 Workspace 选择。
- **FR-14**：文件从 non-ready 变为 `completed + enabled` 时 **MUST** 保留其选择值；若仍选中，则从下一次发送开始自动进入有效检索选择。
- **FR-15**：发送成功、发送失败和用户取消请求 **MUST NOT** 改变文件选择。

### 5.3 发送快照与请求契约

- **FR-16**：`sendMessage()` **MUST** 在请求开始前从活动 Workspace 形成不可变 `knowledge_ids` 快照；请求期间的 toggle 只影响下一次发送。
- **FR-17**：新客户端形成快照时 **MUST** 只包含同时满足 `retrievalSelected = true`、`parseStatus = "completed"`、`enableStatus = "enabled"` 且具有非空 `backendDocumentId` 的文件。
- **FR-18**：快照 **MUST** 使用 `backendDocumentId`，不得使用前端 `FileAsset.id` 的独立别名、KB ID、文件名或文件路径替代 Knowledge ID。
- **FR-19**：快照 **MUST** 按活动目录顺序稳定去重；同一 Knowledge ID 在一次请求中最多出现一次。
- **FR-20**：新客户端 **MUST** 在每次聊天请求中显式发送 `knowledge_ids`，包括没有有效选择时发送空数组；不得通过省略字段表达空选择。
- **FR-21**：选中的 non-ready 文件或尚无 Knowledge ID 的文件 **MUST NOT** 阻止其他 selected + ready 文件发送，也 **MUST NOT** 被静默替换为其 KB ID。
- **FR-22**：`knowledge_ids` **MUST NOT** 写入 Session、用户消息、助手消息、引用、localStorage 或数据库；它只属于单次检索请求。

### 5.4 服务端校验与授权

- **FR-23**：`chatRequestSchema` **MUST** 接受 `knowledge_ids?: string[]`；数组元素必须是 trim 后非空字符串，`null`、非数组、非字符串元素和空白 ID必须在打开 SSE 前返回 `400`。
- **FR-24**：为兼容旧客户端，字段省略时服务端 **MUST** 将其解释为 Session Workspace 最新目录中的全部可检索 Knowledge ID；该兼容路径也只能生成 `knowledge_ids`，不得生成 KB 范围。
- **FR-25**：显式空数组 **MUST** 与字段省略保持不同语义：空数组表示用户取消选择全部文件，服务端不得自动恢复默认全选。
- **FR-26**：服务端 **MUST** 从路由 Session ID加载持久化 Session并重新验证其 Workspace membership；请求体不得指定或覆盖 Workspace。
- **FR-27**：服务端 **MUST** 使用 Session Workspace 的最新目录构造 `completed + enabled` Knowledge ID 白名单，并验证显式数组中的每一个去重后 ID。
- **FR-28**：只要显式数组包含未知、已删除、跨 Workspace、非文件、解析未完成、解析失败、已取消或未启用 ID，服务端 **MUST** 以终态 SSE 错误 `invalid_knowledge_scope` 拒绝整个范围；不得只删除无效 ID后继续。
- **FR-29**：范围校验失败时 **MUST NOT** 调用 retrieval SDK或回答生成器，不得回退到默认全选、KB 范围或无范围调用，也不得持久化助手消息。
- **FR-30**：`invalid_knowledge_scope` 的 detail **MUST** 使用统一文案，不得泄露无效 ID是否存在于其他 Workspace、属于哪个 KB或处于何种内部状态。

### 5.5 仅使用 Knowledge ID 的应用检索

- **FR-31**：`apps/*` 中所有知识检索调用 **MUST** 使用显式 Knowledge ID列表作为范围；KB 可继续用于目录、上传、下载和管理，但 **MUST NOT** 用作检索范围。
- **FR-32**：应用传给 `search.retrieve()` 的输入 **MUST NOT** 设置 `knowledge_base_id`、`knowledge_base_ids`、`tag_ids` 或 `mentioned_items`；非空范围只能通过 `knowledge_ids` 表达。
- **FR-33**：非空范围调用 `search.retrieve()` 时，输入 `knowledge_ids` **MUST** 精确等于服务端已验证、稳定去重的请求数组，不得追加同 Workspace 的其他文件。
- **FR-34**：范围为空时服务端 **MUST NOT** 调用不带范围的 `search.retrieve()`；必须返回 `intent = "no_scope"` 的检索上下文并继续现有无证据生成路径。
- **FR-35**：非空检索 **MUST** 保持原始 `query`、允许的 `history`、`enable_query_understand: true` 和 `enable_query_expansion: true`。
- **FR-36**：现有“缺少唯一默认 KnowledgeQA 模型”兼容重试只 **MAY** 把 `enable_query_understand` 改为 `false`；`knowledge_ids` 必须与第一次完全一致，且重试仍不得加入 KB 范围。
- **FR-37**：无论上游返回什么结果，证据解析 **MUST** 再按本次已验证 Knowledge ID集合过滤；集合外结果不得加载 Chunk/Artifact、生成证据或形成引用。
- **FR-38**：现有 `AbortSignal` **MUST** 继续传递到检索、Chunk/Artifact 加载和回答生成；取消不得触发不带范围或 KB 范围重试。

## 6. 非功能需求

### 6.1 安全与隔离

- **NFR-SEC-1**：浏览器提供的 `knowledge_ids` **MUST** 被视为不可信资源标识；服务端必须根据 Session Workspace 和最新目录重新授权每个 ID。
- **NFR-SEC-2**：未知、跨 Workspace 和当前 Workspace 内不可检索 ID **MUST** 具有相同外部错误语义，避免资源枚举。
- **NFR-SEC-3**：SDK 请求、证据和最终引用 **MUST** 限于本次已验证 ID集合；上游越界结果必须丢弃。
- **NFR-SEC-4**：错误响应、SSE、日志和持久化记录 **MUST NOT** 包含 WeKnora 凭据、认证头或其他 Workspace 的资源元数据。

### 6.2 可靠性与兼容性

- **NFR-REL-1**：客户端映射、服务端校验、兼容重试或取消过程中的任何失败 **MUST NOT** 静默扩大检索范围。
- **NFR-REL-2**：目录刷新必须以文件 ID合并选择状态；状态字段变化不得导致用户显式 toggle 丢失。
- **NFR-COMP-1**：`knowledge_ids` 在服务端请求 schema 中 **MUST** 暂时可选以兼容旧客户端；新客户端必须始终显式发送，字段省略的兼容行为不得依赖 KB ID。
- **NFR-COMP-2**：`ChatResponse`、成功 SSE 事件、消息表和引用表 **MUST** 保持不变；只允许错误码联合增加 `invalid_knowledge_scope`。
- **NFR-COMP-3**：SDK 公共类型可继续为非应用消费者保留 KB 搜索能力；本功能 **MUST NOT** 为多个 ID增加新 SDK 字段或端点。

### 6.3 性能、扩展性与可访问性

- **NFR-PERF-1**：客户端每次发送至多线性扫描一次活动 Workspace 文件数组；不得复制文档内容、章节或 Chunk 来形成 ID列表。
- **NFR-PERF-2**：服务端验证应使用集合成员查询，时间复杂度应为 $O(F + S)$，其中 $F$ 为当前目录文件数，$S$ 为请求去重 ID数；不得为每个 ID重新分页加载整个目录。
- **NFR-SCALE-1**：SDK 范围载荷只随选中且可检索文件数量增长，不得随 KB 数增长，也不得包含重复 ID。
- **NFR-A11Y-1**：每个文件 toggle **MUST** 可通过键盘聚焦、切换并读取 checked 状态；焦点样式不得移除。
- **NFR-A11Y-2**：checked、unchecked 和“当前不可检索” **MUST** 具有程序化名称或文本，不得只依赖颜色。

## 7. API 与内部契约

### 7.1 浏览器聊天请求

```http
POST /api/sessions/:sessionId/messages
Content-Type: application/json
Accept: text/event-stream
```

```ts
interface ChatRequest {
  message: string;
  knowledge_ids?: string[];
}
```

语义：

| 输入 | 服务端解释 |
| --- | --- |
| `{ message, knowledge_ids: ["k1", "k2"] }` | 精确检索已验证的 `k1`、`k2` |
| `{ message, knowledge_ids: ["k1"] }` | 精确检索 `k1` |
| `{ message, knowledge_ids: [] }` | 用户显式取消全部选择；不调用 retrieval SDK |
| `{ message }` | 仅兼容旧客户端；解析为 Session Workspace 全部 ready Knowledge ID |

浏览器 **MUST NOT** 发送 `workspace_id`、`knowledge_base_id` 或 `knowledge_base_ids`。Workspace 只从持久化 Session 推导。

### 7.2 服务端聊天入口

```ts
interface ChatStreamInput {
  sessionId: string;
  message: string;
  knowledgeIds?: readonly string[];
  signal?: AbortSignal;
}
```

实现可以采用对象参数或等价强类型签名，但 `knowledgeIds` 必须从路由显式传到 `ChatService` 和 retrieval 层，不得通过全局 mutable selection、预览文件或 KB 推导。

### 7.3 选择快照

```ts
interface RetrievalSelectionSnapshot {
  knowledgeIds: string[];
}

function snapshotRetrievalSelection(workspace: Workspace): RetrievalSelectionSnapshot {
  return {
    knowledgeIds: uniqueInOrder(
      workspace.files
        .filter(
          (file) =>
            file.retrievalSelected &&
            file.parseStatus === "completed" &&
            file.enableStatus === "enabled" &&
            file.backendDocumentId,
        )
        .map((file) => file.backendDocumentId as string),
    ),
  };
}
```

### 7.4 服务端解析范围

```ts
interface ResolvedRetrievalScope {
  knowledgeIds: string[];
}

// Explicit [] stays empty. Undefined uses every server-authorized ready ID.
function resolveScope(
  requested: readonly string[] | undefined,
  readyKnowledgeIds: readonly string[],
): ResolvedRetrievalScope;
```

不变量：

```ts
resolved.knowledgeIds.every((id) => readyKnowledgeIdSet.has(id));
new Set(resolved.knowledgeIds).size === resolved.knowledgeIds.length;
```

### 7.5 SDK 请求

所有非空应用检索统一为：

```ts
const input: KnowledgeRetrieveInput = {
  query,
  knowledge_ids: resolved.knowledgeIds,
  history,
  enable_query_understand: true,
  enable_query_expansion: true,
};
```

以下应用输入被弃用并禁止：

```ts
// Forbidden in apps/* retrieval calls.
{
  knowledge_base_id: "kb-1",
  knowledge_base_ids: ["kb-1"],
}
```

弃用范围仅针对应用调用。`packages/weknora-sdk` 是通用 SDK，其公开 `KnowledgeRetrieveInput` 可以继续保留 KB 字段以兼容其他消费者。

### 7.6 错误契约

请求建立前：

```ts
interface ApiErrorResponse {
  success: false;
  error: string;
}
```

| HTTP 状态 | 场景 |
| --- | --- |
| `400` | JSON 非法；`message` 非法；`knowledge_ids` 为 null/非数组；元素为非字符串、空或仅空白 |
| `404` | Session 不存在，或其 Workspace membership 已失效且现有隔离规则按 not found 处理 |

请求接受后的范围错误：

```text
event: error
data: {"code":"invalid_knowledge_scope","detail":"所选文件范围当前不可用于检索，请刷新后重试。"}
```

该错误必须是请求唯一终态。沿用当前“用户消息已接受并保留、助手消息不持久化”的失败语义；不得在 `complete` 后发送，也不得调用回答生成器。

## 8. 数据模型

### 8.1 `FileAsset`

| 字段 | 类型 | 约束 | 持久化 |
| --- | --- | --- | --- |
| `id` | `FileId` | UI 稳定文件标识；目录刷新合并 key | 否 |
| `backendDocumentId` | `string \| undefined` | WeKnora Knowledge ID；发送快照来源 | 否 |
| `retrievalSelected` | `boolean` | 文件级权威选择；首次出现默认 `true` | 否 |
| `parseStatus` | `ParseStatus` | 与 `enableStatus` 共同决定当前检索资格 | 上游权威 |
| `enableStatus` | `string` | 只有 `enabled` 可检索 | 上游权威 |
| `knowledgeBaseId` | `string` | 仅目录分组、上传和管理；不得进入聊天检索输入 | 上游权威 |

### 8.2 预览与引用状态

| 字段 | 类型 | 约束 | 检索影响 |
| --- | --- | --- | --- |
| `previewFileId` | `FileId \| null` | 至多一个；只驱动原文面板 | 无 |
| `activeReference` | 现有引用选择对象 `\| null` | 与预览文件一致 | 无 |

### 8.3 持久化模型

N/A — 本功能不新增或修改数据库实体。文件选择、预览和发送范围均不写入数据库。

## 9. 边界情况

- **EC-1**：Workspace 有 A、B 两个 ready 文件。初次加载两者均选中，请求发送 `[A, B]`；取消 A 后发送 `[B]`；重新选中 A 后按目录顺序再次发送 `[A, B]`。
- **EC-2**：用户取消全部文件。新客户端显式发送 `[]`，服务端不调用 retrieval SDK，不得解释为默认全选。
- **EC-3**：A 选中但 processing，B 选中且 ready。客户端只发送 B；A 完成并启用后，下一次自动发送 A、B。
- **EC-4**：processing 的 A 被用户取消，之后变为 ready。A 保持取消，不自动进入请求。
- **EC-5**：目录刷新更新 A 状态并新增 C。A 保留原选择，C 默认选中；被删除 B 不留下选择记录。
- **EC-6**：请求发送后用户 toggle A。进行中的数组不变；下一请求反映新值。
- **EC-7**：用户点击未选中的文件或其历史引用预览原文。预览成功，但该文件仍未选中且不进入下一次请求。
- **EC-8**：显式数组包含当前 Workspace 不存在但其他 Workspace 存在的 ID。返回统一 `invalid_knowledge_scope`，不泄露归属。
- **EC-9**：数组同时包含合法 A 和 invalid/disabled B。整个范围失败；不得只用 A继续。
- **EC-10**：旧客户端省略字段。服务端使用所有 ready Knowledge ID，但 SDK 输入仍不含 KB ID。
- **EC-11**：显式数组包含重复 ID。服务端稳定去重后校验和调用，结果只含一次。
- **EC-12**：上游为范围 `[A, B]` 返回 C 的结果。C 被白名单过滤，不加载原文、不生成证据或引用。
- **EC-13**：查询理解第一次调用失败并触发兼容重试。第二次仍使用相同 `[A, B]` 且不加入 KB ID。
- **EC-14**：`knowledge_ids` 为 null、字符串、包含数字、空字符串或空白字符串。请求在打开 SSE 前返回 `400`。
- **EC-15**：客户端取消请求。取消信号传递到活动调用，不进行无范围/KB 回退，不持久化不完整助手消息。
- **EC-16**：成功切换 Workspace 后，新 Workspace 文件全部默认选中；切换失败时原选择不变。
- **EC-17**：文件搜索或 KB 折叠隐藏已取消文件。恢复显示时仍为取消状态。

## 10. 验收标准

### AC-1：默认每文件全选（FR-1、FR-2、FR-3、FR-8、NFR-A11Y-1、NFR-A11Y-2）

- **Given** Workspace 初次加载三个持久化文件，其中包含 ready、processing 和 disabled 状态
- **When** 文件目录渲染完成
- **Then** 三个文件各自的 toggle 均为 checked，每个控件可键盘访问；non-ready 文件还显示“当前不可检索”语义。

### AC-2：独立多选 toggle（FR-3、FR-4、FR-5、FR-9）

- **Given** A、B、C 都已选中
- **When** 用户取消 B，再取消 A，再重新选中 B
- **Then** 状态依次为 `{A,C}`、`{C}`、`{B,C}`；预览、active reference 和其他文件均不被 toggle 副作用修改。

### AC-3：预览与检索解耦（FR-5、FR-6、FR-7）

- **Given** A 未选中、B 已选中
- **When** 用户点击 A 的文件主体或指向 A 的引用
- **Then** 原文面板打开 A且引用可激活，但选择仍为 A unchecked、B checked；下一次范围不含 A。

### AC-4：刷新合并选择（FR-10、FR-11、FR-14、NFR-REL-2）

- **Given** A 已取消、B 已选中且 processing
- **When** 目录刷新后 A仍存在、B变为 ready，并新增 C
- **Then** A仍取消，B仍选中且开始具备检索资格，C默认选中；任何状态更新都未重置 A、B 的选择。

### AC-5：选择生命周期（FR-12、FR-13、FR-15）

- **Given** 用户已形成非默认多选状态
- **When** 搜索、折叠、切换标签、切换 Session、发送成功、发送失败或取消请求
- **Then** 选择不变；成功切换 Workspace或页面重载后新目录恢复默认全选，失败的 Workspace 切换保留原选择。

### AC-6：多 Knowledge ID发送快照（FR-16、FR-17、FR-18、FR-19、FR-20、NFR-PERF-1、NFR-SCALE-1）

- **Given** 目录顺序为 A、B、C，A/C selected + ready，B selected + processing
- **When** 用户发送消息并在请求进行中取消 C
- **Then** 已发请求精确为 `{ message, knowledge_ids: [A.backendDocumentId, C.backendDocumentId] }`，ID稳定去重且不含 B、KB ID、文件名或内容；下一次才排除 C。

### AC-7：空选择（FR-20、FR-25、FR-34、NFR-REL-1）

- **Given** 用户取消所有 ready 文件
- **When** 新客户端发送消息
- **Then** 请求显式包含 `knowledge_ids: []`，服务端不调用任何 retrieval SDK，不恢复默认全选，并以 `no_scope` 上下文继续无证据生成。

### AC-8：non-ready 选择不阻塞其他文件（FR-4、FR-17、FR-21）

- **Given** A selected + processing、B selected + ready、C unchecked + ready
- **When** 用户发送消息
- **Then** 浏览器只发送 B；A 不阻止发送且不被替换为 KB ID，C因 unchecked 被排除。

### AC-9：请求 schema（FR-23）

- **Given** `knowledge_ids` 分别为省略、空数组、多个合法字符串、null、字符串本身、含数字、含空或空白字符串
- **When** 请求消息接口
- **Then** 前三类通过结构校验；其余在打开 SSE 和调用 `ChatService` 前返回 `400`。

### AC-10：旧客户端兼容且只用 Knowledge（FR-24、FR-31、FR-32、NFR-COMP-1、NFR-COMP-3）

- **Given** 旧客户端发送 `{ message }`，Workspace 有 ready A/B，分别位于不同 KB
- **When** 服务端解析默认范围
- **Then** `search.retrieve()` 输入包含 `knowledge_ids: [A, B]`，不存在 `knowledge_base_id`、`knowledge_base_ids`、Tag 或 Mention 字段，SDK 公共接口无需修改。

### AC-11：显式多文件 SDK 输入（FR-27、FR-31、FR-32、FR-33、FR-35、NFR-SEC-1、NFR-PERF-2）

- **Given** Session 属于 Workspace W，请求显式包含合法 `[A, C]`
- **When** 服务端用 W 的最新目录完成一次校验
- **Then** SDK 输入的范围精确为 `knowledge_ids: [A, C]`，并保留 query、history 和两个 enable 标志；不为每个 ID重复加载目录，也不包含任何 KB 范围。

### AC-12：无效范围整体拒绝（FR-26、FR-27、FR-28、FR-29、FR-30、NFR-SEC-2、NFR-SEC-4、NFR-REL-1）

- **Given** 显式范围分别包含未知、跨 Workspace、已删除、processing、failed、cancelled、disabled 或非文件 ID，并可与合法 ID混合
- **When** 用户发送消息
- **Then** 每种情况都只产生统一 `invalid_knowledge_scope` 终态；不调用 retrieval SDK或生成器，不持久化助手消息，不透露具体无效原因。

### AC-13：兼容重试保持多文件范围（FR-35、FR-36、NFR-REL-1）

- **Given** `[A, B]` 的第一次检索因缺少唯一默认 KnowledgeQA 模型失败
- **When** 服务端执行现有兼容重试
- **Then** 第二次只把 `enable_query_understand` 改为 `false`，`knowledge_ids` 仍精确为 `[A, B]`，且仍无 KB 范围。

### AC-14：上游结果白名单与取消（FR-37、FR-38、NFR-SEC-3）

- **Given** 已验证范围为 `[A, B]`，上游返回 A和越界 C
- **When** 服务端解析结果，或客户端中途取消
- **Then** 只有 A可形成证据；C不触发 Chunk/Artifact 加载，取消信号传递到活动调用，不产生越界引用或不完整助手消息。

### AC-15：协议与持久化兼容（FR-22、NFR-COMP-2）

- **Given** 多文件范围回答成功并持久化用户消息、助手消息和引用
- **When** 读取 Session和数据库记录
- **Then** ChatResponse、成功 SSE、消息和引用结构保持现状，任何持久化记录都不包含 `knowledge_ids` 或文件选择状态，也无数据库迁移。

## 11. 实施与验证范围

规格批准后，实施至少涉及：

| 层 | 目标文件/符号 | 必须验证的行为 |
| --- | --- | --- |
| UI 模型 | `model.ts`、`FileAsset`、`WorkspaceState` | 每文件 `retrievalSelected`；preview 字段与检索解耦 |
| 目录合并 | `createWorkspaceController.ts`、`loadFiles()` | 初次全选、按 ID保留、new=true、状态变化不重置 |
| 文件面板 | `LibraryPanel.tsx`、`workspace.css` | 独立 checkbox、任意多选、non-ready 语义、预览按钮解耦 |
| 原文/引用 | `EvidencePanel.tsx`、`activateReference()` | preview 正常，但不改变检索选择 |
| 发送控制器 | `sendMessage()`、`WorkspaceApiClient.streamChat()` | 多 ID快照、显式空数组、请求期间不可变 |
| 共享契约 | `shared/contracts.ts`、`ChatRequest` | `knowledge_ids?: string[]` |
| 请求校验 | `server/validation.ts` | 数组与元素校验；省略/空数组语义不同 |
| 消息路由 | `messages.ts` | 显式透传数组，Session授权与取消不回归 |
| 聊天/检索 | `chat/service.ts`、`chat/retrieval.ts` | 服务端白名单、多 ID、空范围、旧客户端兼容、零 KB 检索字段 |
| 相关规格 | `reference-highlight-spec.md` | 删除应用检索同时发送 KB ID的冲突要求 |

必需验证：

1. `WorkspacePage.test.tsx`：默认全部 checked、独立 toggle、non-ready 状态、preview 解耦和键盘语义。
2. `createWorkspaceController.test.ts`：目录刷新选择合并、多 ID发送快照、显式空数组、Session/Workspace 生命周期和引用解耦。
3. `api.test.ts`：多个和零个 `knowledge_ids` 精确 JSON 序列化。
4. `messages.test.ts`：schema、透传、旧客户端省略字段和取消传播。
5. `server.test.ts`：多 ID SDK 输入、没有 KB字段、旧客户端全 ready ID、空范围、整体拒绝、重试和上游白名单。
6. `packages/weknora-sdk/src/search.test.ts`：现有测试已证明数组原样序列化；SDK 未改时不新增重复测试。
7. 实施后运行相关 Vitest、`pnpm --filter @sjtu-knowledge/web typecheck` 和 `just verify`。

## 12. 明确不在范围内

- **OS-1**：按 KB 选择、KB 全选 checkbox、KB 作为 retrieval scope。不实现；KB 检索在应用层被弃用。
- **OS-2**：把选择持久化到 Session、消息、数据库或 localStorage。不实现；页面重载后默认全选。
- **OS-3**：改变 WeKnora 服务端、增加 SDK 多 ID端点或删除 SDK 公共 KB字段。不实现；现有 `knowledge_ids` 已支持数组。
- **OS-4**：改变 Query Understanding、Expansion、Rerank、Chunk、Embedding、证据句或引用协议。不属于选择范围。
- **OS-5**：为 non-ready 文件触发解析、启用或自动修复。不实现；它们可保持选择，但 ready 前不进入请求。
- **OS-6**：新增独立全局“全选/全不选”状态。可后续增加批量操作，但权威状态仍必须在每个文件上。
- **OS-7**：因打开原文或点击引用而自动改变检索选择。不实现；preview 与 retrieval selection 必须解耦。
- **OS-8**：新增检索范围审计表、遥测或持久化日志。不实现。

## 13. 仓库证据

- `LibraryPanel.tsx` 当前文件主体直接调用 `selectFile(file.id)`，并用全局 `selectedFileId` 决定单个图标样式；没有每文件 checkbox。
- `EvidencePanel.tsx` 和 `activateReference()` 当前依赖 `selectedFileId` 打开原文，证明该状态本质上是 preview，而不是多文件 retrieval scope。
- `loadFiles()` 当前重新构造整个 `FileAsset[]`，实施时必须按 ID合并 `retrievalSelected`，否则刷新会丢失 toggle。
- `sendMessage()` 当前只发送 `{ message }`，`chatRequestSchema` 也只校验 `message`。
- `apps/web` 唯一搜索 SDK 调用位于 `server/chat/retrieval.ts`；当前同时发送 `knowledge_base_ids` 和 `knowledge_ids`。
- `KnowledgeRetrieveInput.knowledge_ids?: string[]` 已原生支持零个以外的多个 ID；`SearchApi.retrieve()` 原样序列化输入。
- `resolveRetrievedChunks()` 已接收允许 Knowledge ID集合并过滤越界结果，可直接延续多 ID白名单语义。
