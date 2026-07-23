# 文件面板单文档检索范围规格

- 状态：In Review
- 作者：Codex
- 日期：2026-07-23
- 审阅者：项目维护者
- 适用范围：`apps/web`
- 相关文档：[`reference-highlight-spec.md`](./reference-highlight-spec.md)、[`workspace-isolation-boundaries.md`](./workspace-isolation-boundaries.md)

## 1. 现状与可行性结论

当前文件面板已经具有单文件选择状态，但该状态尚未进入聊天检索请求：

| 能力 | 当前实现 | 目标结论 |
| --- | --- | --- |
| 文件选择 | 文件行调用 `controller.selectFile(file.id)`，`WorkspaceState.selectedFileId` 保存单个前端文件 ID | MUST 复用该单选状态，并支持再次点击已选文件以清除选择 |
| 原文预览 | 选择文件会加载文档并驱动右侧原文面板；点击引用也会选择对应文件 | MUST 保持；被引用文件成为下一次发送时的检索范围，直到用户清除或改选 |
| 聊天请求 | `ChatRequest` 目前只有 `message` | MUST 增加可选 `selected_document_id`，值为 WeKnora Knowledge ID，而不是前端行 ID |
| 会话授权 | 消息路由先通过持久化 Session 重新授权其 Workspace | MUST 保持；检索范围只能在该 Session 所属 Workspace 内解析 |
| 检索范围 | `retrieve()` 列出 Workspace 内全部文件，筛选 `completed + enabled` 后，同时发送全部 `knowledge_base_ids` 和 `knowledge_ids` | 无选择时保持；有选择时只发送 `knowledge_ids: [selectedDocumentId]`，不得发送 Workspace 的 KB ID 列表 |
| SDK 能力 | `KnowledgeRetrieveInput` 已支持 `knowledge_ids?: string[]` | 无需修改 `@sjtu-knowledge/weknora-sdk` 公共 API |
| 数据持久化 | `selectedFileId` 是 Workspace 页面内存状态，不属于 Session 或消息 | MUST 保持；无需数据库迁移 |

本功能是检索范围收窄，不是新的检索算法。查询理解、查询扩展、历史消息、证据句解析、回答生成、引用净化和 SSE 事件协议均沿用现有链路。

## 2. 背景与目标

当前用户即使在文件面板中打开了某个文档，随后发送的问题仍会检索当前 Workspace 下所有已启用知识库中的所有可检索文档。界面展示的选择状态与服务端实际检索范围不一致，用户无法可靠地针对一份文档提问。

本功能将文件面板中的单文档选择变为下一次及后续聊天发送的检索范围。浏览器在每次发送开始时把选中文件映射为其后端 Knowledge ID，并随消息提交。服务端不得信任该 ID：必须以 Session 所属 Workspace 的最新目录为授权与可检索状态来源。校验通过后，增强检索 SDK 调用只能包含该文档 ID，不得再包含 Workspace 的知识库列表。

成功标准：用户选中一份可检索文档后发送问题，WeKnora `search.retrieve()` 请求只收到该文档的 Knowledge ID；用户清除选择后，后续问题恢复当前 Workspace 的既有全范围检索；过期、跨 Workspace、未完成或未启用的文档 ID 不会导致全范围降级或越权检索。

## 3. 术语、状态与端到端流程

### 3.1 术语

- **前端文件 ID（File ID）**：`FileAsset.id`，用于 Workspace UI 状态和引用映射。
- **文档 ID（Document ID）**：`FileAsset.backendDocumentId`，对应 WeKnora Knowledge ID，也是 `selected_document_id` 的值。
- **单文档范围（Selected-document scope）**：一次聊天请求明确携带一个 `selected_document_id`。
- **Workspace 范围（Workspace scope）**：聊天请求未携带 `selected_document_id`，沿用当前全部 `completed + enabled` 文件范围。
- **可检索文档（Retrievable document）**：属于 Session Workspace，且服务端最新目录中同时满足 `parseStatus = "completed"`、`enableStatus = "enabled"` 的文件 Knowledge。
- **发送快照（Submission snapshot）**：`sendMessage()` 接受发送时读取到的消息文本、Session ID、Workspace ID 和选中文档 ID。请求开始后 UI 状态变化不得修改该请求。

### 3.2 选择状态机

| 当前状态 | 用户动作 | 下一状态 | 检索影响 |
| --- | --- | --- | --- |
| 无选择 | 点击文件 A | 文件 A | 后续发送请求文档 A |
| 文件 A | 点击文件 B | 文件 B | 后续发送请求文档 B |
| 文件 A | 再次点击文件 A | 无选择 | 后续发送恢复 Workspace 范围 |
| 任意 | 点击引用到文件 C | 文件 C | 后续发送请求文档 C |
| 任意 | 切换 Workspace | 无选择 | 新 Workspace 使用 Workspace 范围 |
| 文件 A | A 或其 KB 被删除/刷新后消失 | 无选择 | 后续发送恢复 Workspace 范围 |
| 文件 A | 切换 Session、文件/会话标签或搜索过滤 | 文件 A | 选择不变 |
| 文件 A | 页面刷新/重新挂载 | 无选择 | 不跨页面生命周期持久化 |

### 3.3 端到端流程

1. 用户在文件面板选择一份文件；UI 设置 `selectedFileId`、清除旧的 active reference，并沿用现有逻辑加载原文。
2. 用户发送消息时，控制器在活动 Workspace 的 `files` 中解析 `selectedFileId`，取得 `backendDocumentId` 并形成发送快照。
3. 有选择时浏览器提交 `{ message, selected_document_id }`；无选择时只提交 `{ message }`。
4. 消息路由校验 JSON 和 Session ID，重新授权持久化 Session 所属 Workspace；请求不得自行指定 Workspace。
5. `ChatService` 使用该 Workspace-scoped service 加载最新知识目录。
6. 有 `selected_document_id` 时，服务端要求它精确匹配一个可检索文档；否则终止本次回答，且不得调用检索 SDK或回答生成器。
7. 校验通过后调用 `client.search.retrieve()`：
   - 单文档范围：仅传 `knowledge_ids: [selected_document_id]`；
   - Workspace 范围：沿用全部可检索 `knowledge_ids` 和去重后的 `knowledge_base_ids`。
8. 服务端继续按同一允许 ID 集合过滤上游结果、解析证据、生成回答和持久化引用。

## 4. 功能需求

### 4.1 文件面板选择

- **FR-1**：活动 Workspace **MUST** 最多具有一个选中文件；无选择时 `selectedFileId` **MUST** 为 `null`。
- **FR-2**：点击一个持久化文件行 **MUST** 选择该文件并沿用现有原文加载行为；上传中的临时行 **MUST NOT** 成为文档检索范围。
- **FR-3**：再次点击当前已选文件行 **MUST** 清除选择，使后续发送恢复 Workspace 范围。
- **FR-4**：点击另一文件行 **MUST** 原子地用新文件替换旧选择，不得出现多选状态。
- **FR-5**：选中文件的整行 **MUST** 具有可辨识的选中样式；不得只改变状态图标而使文件名和点击目标缺少选中语义。
- **FR-6**：文件行按钮 **MUST** 通过 `aria-pressed="true|false"` 暴露选中状态，且选中样式不得移除现有键盘焦点样式。
- **FR-7**：用户直接选择、改选或清除文件时 **MUST** 清除 `activeReference`；选择范围不得保留一个指向其他文件的 active reference。
- **FR-8**：文件搜索、知识库折叠、文件/会话标签切换和 Session 切换 **MUST NOT** 隐式清除当前文件选择。
- **FR-9**：文件选择 **MUST** 只引用活动 Workspace 当前目录中的文件；控制器不得从非活动 Workspace 解析发送范围。
- **FR-10**：选择 `parseStatus` 或 `enableStatus` 不满足可检索条件的文件仍 **MAY** 用于现有原文预览，但客户端不得据此宣称服务端会接受其检索范围。

### 4.2 发送快照与浏览器请求

- **FR-11**：`sendMessage()` **MUST** 在开始请求前形成不可变发送快照；快照中的选中文档必须由活动 Workspace 的 `selectedFileId -> FileAsset.backendDocumentId` 映射得到。
- **FR-12**：快照包含有效选中文档时，浏览器 **MUST** 发送 `selected_document_id`，且值 **MUST** 是 `backendDocumentId`，不得发送 `FileAsset.id`、KB ID、文件名或路径替代它。
- **FR-13**：没有选中文件时，浏览器 **MUST** 省略 `selected_document_id`；不得发送空字符串、`null`、空数组或 Workspace 的全部文档 ID。
- **FR-14**：如果 `selectedFileId` 非空但对应文件已不存在或缺少 `backendDocumentId`，客户端 **MUST** 阻止该次发送并展示可读错误；不得静默省略字段后扩大为 Workspace 范围。
- **FR-15**：请求开始后选择、改选或清除文件 **MUST NOT** 改变进行中请求的范围；新的选择只影响下一次发送。
- **FR-16**：发送成功或失败 **MUST NOT** 自动清除选中文件；用户可以连续针对同一文档提问。
- **FR-17**：`selected_document_id` **MUST NOT** 写入 Session、用户消息、助手消息、引用或数据库；它只属于单次检索请求。

### 4.3 服务端校验与授权

- **FR-18**：`chatRequestSchema` **MUST** 接受可选的非空字符串 `selected_document_id`；非字符串、空字符串、仅空白字符串和 `null` **MUST** 在打开 SSE 前返回 `400`。
- **FR-19**：服务端 **MUST** 先通过路由 Session ID 加载持久化 Session 并重新验证其 Workspace membership；客户端不得通过消息体指定或覆盖 Workspace。
- **FR-20**：服务端 **MUST** 使用 Session Workspace 对应的固定 Workspace-scoped `WeKnoraService` 解析文档范围。
- **FR-21**：存在 `selected_document_id` 时，服务端 **MUST** 从最新 Workspace 文档目录中找到 ID 完全相等且 `completed + enabled` 的文件，才能接受该范围。
- **FR-22**：未知、已删除、跨 Workspace、解析未完成、解析失败、已取消或未启用的 `selected_document_id` **MUST** 产生终态 SSE 错误 `invalid_document_scope`；服务端 **MUST NOT** 调用 `search.retrieve()` 或回答生成器，也不得持久化助手消息。
- **FR-23**：单文档范围校验失败时服务端 **MUST NOT** 降级为 Workspace 范围、无范围检索或不带范围的 SDK 调用。
- **FR-24**：`invalid_document_scope` 的对外 detail **MUST** 使用统一文案，不得透露该 ID 是否存在于其他 Workspace、属于哪个 KB 或处于何种内部状态。
- **FR-25**：前端选中样式、缓存目录和请求字段均不得替代服务端校验；最新服务端目录是归属和可检索状态的权威来源。

### 4.4 Retrieval SDK 调用

- **FR-26**：请求未携带 `selected_document_id` 时，`retrieve()` **MUST** 保持现有 Workspace 范围行为：列出全部 `completed + enabled` 文件，发送去重后的 `knowledge_ids` 和 `knowledge_base_ids`。
- **FR-27**：请求携带并通过校验的 `selected_document_id` 时，`search.retrieve()` 输入 **MUST** 精确包含 `knowledge_ids: [selected_document_id]`，数组长度必须为 `1`。
- **FR-28**：单文档范围的 SDK 输入 **MUST NOT** 包含 `knowledge_base_id`、`knowledge_base_ids`、`tag_ids` 或 `mentioned_items`；不得用文档所属 KB 补充或扩大范围。
- **FR-29**：两种范围都 **MUST** 保持原始 `query`、允许的 `history`、`enable_query_understand: true` 和 `enable_query_expansion: true` 行为。
- **FR-30**：当现有兼容逻辑因缺少默认 KnowledgeQA 模型而以 `enable_query_understand: false` 重试时，重试 **MUST** 保持第一次调用完全相同的文档范围；单文档模式仍不得加入 KB ID。
- **FR-31**：Workspace 范围没有可检索文档时 **MUST** 继续返回 `intent = "no_scope"` 且不调用 SDK；单文档范围无效时必须使用 `invalid_document_scope`，不得混同为 `no_scope`。
- **FR-32**：无论上游返回什么结果，证据解析 **MUST** 再按本次允许的 Knowledge ID 集合过滤；单文档范围的允许集合只能是所选 ID。
- **FR-33**：现有 `AbortSignal` **MUST** 继续传递到目录、检索、Chunk/Artifact 加载和回答生成链路；取消请求不得触发扩大范围的重试。

### 4.5 生命周期与引用交互

- **FR-34**：成功切换 Workspace 时 **MUST** 清除 `selectedFileId` 和 `activeReference`；切换失败时必须保留原 Workspace 的状态。
- **FR-35**：删除选中文件、删除其 KB，或目录刷新后选中文件不再存在时 **MUST** 清除选择和 active reference。
- **FR-36**：选择状态 **MUST** 属于活动 Workspace 页面，而不是某个 Session；在同一 Workspace 内切换 Session 后仍作用于下一次发送。
- **FR-37**：页面刷新、重新挂载或新建控制器时 **MUST** 从无选择开始；本功能不得增加本地存储或服务端持久化。
- **FR-38**：点击合法引用 **MUST** 沿用现有行为选择其文件；该文件因此成为后续发送的单文档范围，直到用户清除、改选或生命周期规则将其清除。

## 5. 非功能需求

### 5.1 安全与隔离

- **NFR-SEC-1**：浏览器提供的 `selected_document_id` **MUST** 被视为不可信资源标识；服务端必须以 Session Workspace 和最新目录重新授权。
- **NFR-SEC-2**：跨 Workspace ID、未知 ID 和当前 Workspace 内不可检索 ID **MUST** 具有相同的 `invalid_document_scope` 外部语义，避免资源枚举。
- **NFR-SEC-3**：单文档 SDK 请求和最终引用 **MUST** 只包含所选文档；上游返回的其他 Knowledge 结果必须丢弃。
- **NFR-SEC-4**：错误响应、SSE、日志和持久化记录 **MUST NOT** 包含 WeKnora 凭据、认证头或其他 Workspace 的资源元数据。

### 5.2 可靠性与兼容性

- **NFR-REL-1**：任何选择映射或服务端范围校验失败都 **MUST NOT** 静默扩大检索范围。
- **NFR-REL-2**：单文档范围接受后，查询理解兼容重试、上游结果过滤和取消路径必须保持同一个 ID 集合。
- **NFR-COMP-1**：`selected_document_id` **MUST** 为可选字段；未升级客户端继续发送 `{ message }` 时必须保持当前 Workspace 范围行为。
- **NFR-COMP-2**：`ChatResponse`、`StreamHandlers` 的已有成功事件、消息表和引用表结构 **MUST** 保持不变；仅错误码联合类型可增加 `invalid_document_scope`。
- **NFR-COMP-3**：`KnowledgeRetrieveInput` 已满足本功能，`@sjtu-knowledge/weknora-sdk` 公共类型和序列化实现 **MUST NOT** 为本功能增加重复字段或新端点。

### 5.3 性能、可扩展性与可访问性

- **NFR-PERF-1**：单文档模式传给 `search.retrieve()` 的范围载荷 **MUST** 为常数大小：一个 `knowledge_ids` 元素、零个 KB/标签范围元素。
- **NFR-PERF-2**：客户端发送范围解析 **MUST** 只扫描一次活动 Workspace 文件数组；不得为选中文档复制文档内容或已加载章节。
- **NFR-SCALE-1**：单文档模式的 SDK 范围大小 **MUST NOT** 随 Workspace 的 KB 数或文件数增长；服务端授权所需目录读取沿用现有有界分页机制。
- **NFR-A11Y-1**：文件选择、改选和清除 **MUST** 可仅用键盘完成；每个文件按钮必须有可访问名称和 `aria-pressed` 状态。
- **NFR-A11Y-2**：选中状态 **MUST NOT** 只依赖颜色；整行样式必须包含边框、背景、图标或文本语义中的至少一种非颜色差异，并保持可见焦点。

## 6. API 与内部契约

### 6.1 浏览器聊天请求

```http
POST /api/sessions/:sessionId/messages
Content-Type: application/json
Accept: text/event-stream
```

```ts
interface ChatRequest {
  message: string;
  selected_document_id?: string;
}
```

约束：

- `message`：沿用现有非空字符串规则。
- `selected_document_id`：可选、非空、去除首尾空白后仍非空的 WeKnora Knowledge ID。
- 浏览器不得发送 `workspace_id`、`knowledge_base_ids` 或 `knowledge_ids`；服务端从 Session 和已选文档推导这些信息。
- 无选择示例：`{ "message": "总结本工作区的课程要求" }`。
- 单文档示例：`{ "message": "总结这一章", "selected_document_id": "knowledge-123" }`。

### 6.2 服务端聊天入口

```ts
interface ChatStreamInput {
  sessionId: string;
  message: string;
  selectedDocumentId?: string;
  signal?: AbortSignal;
}
```

实现可以使用对象参数或等价的强类型签名，但 `selectedDocumentId` 必须从路由显式传到 `ChatService` 和 retrieval 层，不得通过全局变量、可变 Workspace service 或浏览器缓存隐式读取。

### 6.3 检索范围模型

```ts
type RetrievalScope =
  | { mode: "workspace" }
  | { mode: "document"; documentId: string };

interface ResolvedRetrievalScope {
  mode: "workspace" | "document";
  knowledgeIds: string[];
  knowledgeBaseIds: string[];
}
```

核心不变量：

```ts
if (scope.mode === "document") {
  scope.knowledgeIds.length === 1;
  scope.knowledgeIds[0] === selectedDocumentId;
  scope.knowledgeBaseIds.length === 0;
}
```

### 6.4 SDK 请求

单文档范围：

```ts
const input: KnowledgeRetrieveInput = {
  query,
  knowledge_ids: [selectedDocumentId],
  history,
  enable_query_understand: true,
  enable_query_expansion: true,
};
```

Workspace 范围保持现状：

```ts
const input: KnowledgeRetrieveInput = {
  query,
  knowledge_base_ids: deduplicatedKnowledgeBaseIds,
  knowledge_ids: deduplicatedKnowledgeIds,
  history,
  enable_query_understand: true,
  enable_query_expansion: true,
};
```

### 6.5 错误契约

#### 请求建立前的 HTTP 错误

```ts
interface ApiErrorResponse {
  success: false;
  error: string;
}
```

| HTTP 状态 | 场景 |
| --- | --- |
| `400` | JSON 非法；`message` 非法；`selected_document_id` 为非字符串、空、仅空白或 `null` |
| `404` | Session 不存在，或其 Workspace membership 已失效且现有隔离规则按 not found 处理 |

#### 请求接受后的 SSE 范围错误

```text
event: error
data: {"code":"invalid_document_scope","detail":"所选文档当前不可用于检索，请重新选择。"}
```

该错误沿用当前“已接受用户消息、未产生助手消息”的失败语义。它必须是该请求唯一终态；不得先发送 `complete`，也不得调用回答生成器。现有 provider、configuration、empty-answer 错误语义保持不变。

## 7. 数据模型

### 7.1 `WorkspaceState` 选择状态

| 字段 | 类型 | 约束 | 持久化 |
| --- | --- | --- | --- |
| `selectedFileId` | `FileId \| null` | 只能指向活动 Workspace 当前 `files` 中的一项；单选 | 否 |
| `activeReference` | 现有引用选择对象 `\| null` | 直接文件选择时清除；引用激活时可与 `selectedFileId` 同时设置 | 否 |

### 7.2 `FileAsset` ID 映射

| 字段 | 类型 | 用途 | 信任边界 |
| --- | --- | --- | --- |
| `id` | `FileId` | UI 行、预览和引用映射 | 仅浏览器状态 |
| `backendDocumentId` | `string \| undefined` | 形成 `selected_document_id` | 只能作为服务端校验输入，不能作为授权证明 |
| `knowledgeBaseId` | `string` | 文件分组；Workspace 范围检索 | 单文档请求不得发送 |
| `parseStatus` | `ParseStatus` | UI 状态提示 | 服务端最新值才决定是否可检索 |
| `enableStatus` | `string` | UI 状态提示 | 服务端最新值才决定是否可检索 |

### 7.3 持久化模型

N/A — 本功能不增加或修改数据库实体。Session、消息和引用不保存选择范围；刷新页面后选择为空。

## 8. 边界情况

- **EC-1**：已选文件在点击发送前被目录刷新移除或缺少 `backendDocumentId`。客户端阻止发送并保留草稿；不得扩大到 Workspace 范围。
- **EC-2**：请求已发送后用户立刻改选文件。进行中请求继续使用发送快照；下一次请求使用新文件。
- **EC-3**：请求携带当前 Workspace 不存在但另一个 Workspace 存在的 ID。返回统一 `invalid_document_scope`，不调用 SDK，不泄露另一 Workspace 信息。
- **EC-4**：文件在客户端目录中显示为 ready，但发送前被上游禁用、删除或重新解析。服务端最新目录校验失败，按 `invalid_document_scope` 处理。
- **EC-5**：文件解析完成但 `enableStatus != "enabled"`。不得检索，不得回退全 Workspace。
- **EC-6**：上游在单文档 SDK 调用中错误返回另一文档的结果。结果被允许 ID 集合过滤，不生成证据或引用。
- **EC-7**：第一次单文档检索因缺少默认 KnowledgeQA 模型失败。兼容重试仍只传所选 ID，并且不传 KB ID。
- **EC-8**：用户点击同一文件对应的历史引用。选择保持该文件，后续请求仍为该文件范围；用户再次点击文件行可清除范围。
- **EC-9**：搜索条件隐藏已选文件或用户切换到会话标签。选择保留；恢复文件显示时同一行仍为选中状态。
- **EC-10**：选中文件所属 KB 被删除。目录、选择和 active reference 一起清理；后续请求恢复 Workspace 范围。
- **EC-11**：消息体显式发送 `selected_document_id: null`、`""` 或仅空白。请求在打开 SSE 前返回 `400`。
- **EC-12**：客户端取消单文档请求。取消信号传递到当前上游调用；不得发起无范围重试或持久化不完整助手消息。
- **EC-13**：选中文件原文加载失败。若服务端仍确认其 `completed + enabled`，加载失败只影响预览，不自动扩大或改变检索范围。
- **EC-14**：同一 Workspace 切换 Session。选择保留，因为它属于 Workspace 页面；新 Session 的下一次请求使用同一选择。
- **EC-15**：Workspace 切换请求失败。原 Workspace 和文件选择保持不变，不得提前清除。

## 9. 验收标准

### AC-1：选择单个文件（FR-1、FR-2、FR-5、FR-6、NFR-A11Y-1、NFR-A11Y-2）

- **Given** 文件面板中存在文件 A，当前无选择
- **When** 用户通过鼠标或键盘触发文件 A 的行按钮
- **Then** 仅文件 A 的整行显示选中状态，按钮为 `aria-pressed="true"`，并开始或复用 A 的原文加载。

### AC-2：清除选择（FR-3、FR-7、FR-16）

- **Given** 文件 A 已选中
- **When** 用户再次触发文件 A 的行按钮
- **Then** `selectedFileId` 和 `activeReference` 均为空，文件 A 为 `aria-pressed="false"`，后续发送不携带 `selected_document_id`。

### AC-3：替换选择（FR-1、FR-4、FR-7、FR-9）

- **Given** 活动 Workspace 中的文件 A 已选中且文件 B 可见
- **When** 用户选择文件 B
- **Then** B 成为唯一选中文件，A 取消选中，发送范围映射自 B，而非非活动 Workspace 的同名或同 ID UI 行。

### AC-4：选择生命周期（FR-8、FR-34、FR-35、FR-36、FR-37）

- **Given** 文件 A 已选中
- **When** 用户依次执行搜索过滤、标签切换或同 Workspace Session 切换
- **Then** A 保持选中；成功切换 Workspace、删除 A/其 KB、刷新后 A 消失或重新挂载页面时选择变为空；失败的 Workspace 切换保留 A。

### AC-5：引用激活成为范围（FR-7、FR-38）

- **Given** 助手消息引用文件 C
- **When** 用户激活该引用
- **Then** C 成为选中文件并打开现有证据视图；下一次发送携带 C 的 `backendDocumentId`，直到用户清除或改选。

### AC-6：选中文档发送快照（FR-11、FR-12、FR-15、NFR-PERF-2）

- **Given** 文件 A 的 `FileAsset.id = "ui-a"`、`backendDocumentId = "knowledge-a"`
- **When** 用户发送消息并在请求进行中改选 B
- **Then** 已发请求体为 `{ message, selected_document_id: "knowledge-a" }`，不包含 `"ui-a"`；下一请求才使用 B。

### AC-7：无选择向后兼容（FR-13、FR-26、FR-31、NFR-COMP-1）

- **Given** 当前没有选中文件且 Workspace 有多个 ready 文件
- **When** 旧客户端或新客户端发送 `{ message }`
- **Then** 服务端沿用现有 Workspace 范围，向 SDK 发送全部去重后的 ready Knowledge ID 和 KB ID；Workspace 无 ready 文件时不调用 SDK并返回 `no_scope` 上下文。

### AC-8：单文档 SDK 请求（FR-19、FR-20、FR-21、FR-27、FR-28、FR-29、NFR-SEC-1、NFR-PERF-1、NFR-SCALE-1）

- **Given** Session 属于 Workspace A，`knowledge-a` 是 A 中 `completed + enabled` 的文件
- **When** 请求携带 `selected_document_id: "knowledge-a"`
- **Then** 服务端以 Session A 的 service 校验后只调用一次 `search.retrieve()`；输入包含 `knowledge_ids: ["knowledge-a"]`、查询、历史和两个启用标志，且不存在任何 KB、Tag 或 Mention 范围字段。

### AC-9：无效范围绝不降级（FR-22、FR-23、FR-24、FR-25、FR-31、NFR-SEC-2、NFR-REL-1）

- **Given** 所选 ID 分别为未知、跨 Workspace、已删除、processing、failed、cancelled 或 disabled 文档
- **When** 用户发送消息
- **Then** 每种情况都只产生 `invalid_document_scope` 终态，detail 不区分原因，`search.retrieve()` 和回答生成器均未调用，且没有助手消息。

### AC-10：请求字段校验（FR-18）

- **Given** 消息体的 `selected_document_id` 分别为 `null`、数字、空字符串或仅空白
- **When** 请求消息接口
- **Then** 每个请求均在打开 SSE 和调用 `ChatService` 前返回 `400`；省略该字段则通过校验。

### AC-11：查询理解兼容重试保持范围（FR-29、FR-30、NFR-REL-2）

- **Given** 单文档第一次检索因“没有唯一默认 KnowledgeQA 模型”失败
- **When** 服务端执行现有兼容重试
- **Then** 第二次输入只把 `enable_query_understand` 改为 `false`，仍为同一个单元素 `knowledge_ids`，且仍无 KB ID。

### AC-12：上游结果隔离与取消（FR-32、FR-33、NFR-SEC-3、NFR-SEC-4、NFR-REL-2）

- **Given** 单文档请求允许 A，但上游结果同时包含 A 和 B
- **When** 服务端解析结果，或客户端在解析期间取消
- **Then** 只有 A 可产生证据；取消信号传递到活动调用，不生成 B 的引用、不发起宽范围调用、不持久化不完整助手消息。

### AC-13：隐藏与不可检索文件（FR-8、FR-10、NFR-A11Y-1）

- **Given** 用户选中 processing 或 disabled 文件 A，随后搜索条件隐藏该行
- **When** 用户恢复搜索并查看文件面板
- **Then** A 仍显示为唯一选中且可键盘清除；发送时服务端按 AC-9 拒绝，而不是在客户端宣称其可检索。

### AC-14：协议和数据兼容（FR-17、NFR-COMP-2、NFR-COMP-3）

- **Given** 单文档回答成功并持久化用户消息、助手消息和引用
- **When** 读取 Session、数据库记录和 SDK 请求类型
- **Then** 消息与引用结构保持现状，任何记录都不含选择字段，不产生迁移，SDK 继续使用现有 `KnowledgeRetrieveInput.knowledge_ids`。

### AC-15：前端映射失效（FR-14、NFR-REL-1）

- **Given** `selectedFileId` 非空，但发送时活动目录不存在该文件或其 `backendDocumentId` 缺失
- **When** 用户发送消息
- **Then** 控制器返回失败、保留草稿并显示可读错误，且不调用 `streamChat()`。

## 10. 实施与验证范围

规格批准后，实施至少涉及以下现有位置：

| 层 | 目标文件/符号 | 必须验证的行为 |
| --- | --- | --- |
| 共享契约 | `apps/web/src/shared/contracts.ts`、`ChatRequest` | 可选 `selected_document_id`，成功响应不变 |
| 文件面板 | `LibraryPanel.tsx`、`workspace.css` | 单选、再次点击清除、整行选中、`aria-pressed` |
| 控制器 | `createWorkspaceController.ts` | `backendDocumentId` 发送快照、失效映射阻止发送、生命周期 |
| 浏览器 API | `features/workspace/api.ts` | JSON 原样序列化可选字段 |
| 请求校验 | `server/validation.ts` | 缺省合法；空、空白、null、非字符串为 400 |
| 消息路由 | `routes/api/sessions/[sessionId]/messages.ts` | 将选中文档 ID显式传给 ChatService，授权与取消不回归 |
| 聊天服务 | `server/chat/service.ts` | Session Workspace 校验、`invalid_document_scope`、不调用生成器 |
| 检索 | `server/chat/retrieval.ts` | workspace/document 两种输入、重试范围、结果白名单 |

必需的可执行验证：

1. `WorkspacePage.test.tsx`：文件行选择、整行/ARIA 状态、再次点击清除。
2. `createWorkspaceController.test.ts`：选中/无选择请求体、发送快照、映射失效、Workspace/Session 生命周期。
3. `api.test.ts`：`selected_document_id` 的请求序列化保持精确。
4. `messages.test.ts`：schema 拒绝非法字段，路由透传合法 ID，取消行为保持。
5. `server.test.ts`：单文档 SDK 输入、无选择兼容、失效/跨 Workspace/非 ready 拒绝、重试与上游结果过滤。
6. `packages/weknora-sdk/src/search.test.ts`：现有测试已证明 `knowledge_ids` 会原样序列化；若 SDK 源码未改，不要求新增 SDK 行为测试。
7. 实施完成后运行相关 Vitest、`pnpm typecheck` 和仓库 `just verify`。

## 11. 明确不在范围内

- **OS-1**：多文档选择或选择整个 KB。不实现；本需求明确为单个 document ID。
- **OS-2**：按 Session 持久化检索范围、刷新恢复选择或把范围写入消息。不实现；选择是瞬时 Workspace UI 状态。
- **OS-3**：修改 WeKnora 服务端、增加 SDK 端点或重命名 `knowledge_ids`。现有 SDK 契约已经满足需求。
- **OS-4**：改变查询理解、查询扩展、Rerank、证据句切分、生成提示词或引用协议。不属于检索范围选择。
- **OS-5**：清除或裁剪历史消息。历史可能包含其他文档的既有对话，但本规格只约束本次 retrieval SDK 的数据源范围。
- **OS-6**：为 processing、failed、cancelled 或 disabled 文件自动启用、等待解析或触发重新解析。不实现；服务端明确拒绝不可检索范围。
- **OS-7**：在聊天输入框增加范围 Chip、下拉选择器或独立范围管理面板。不实现；首版入口仅为现有文件面板。
- **OS-8**：把“打开原文”和“选择检索范围”拆成两个独立状态。不实现；按用户要求和现有单选模型，文件选择同时承担两种语义。
- **OS-9**：新增遥测、审计表或检索范围日志。不实现；本功能不引入持久化或可观测性基础设施。

## 12. 仓库证据

- `LibraryPanel.tsx` 的持久化文件行已调用 `selectFile(file.id)`，但当前仅在状态图标上附加选中 class，且没有 `aria-pressed`。
- `createWorkspaceController.ts` 已维护单个 `selectedFileId`，在 Workspace 切换、选中文件删除、KB 删除和目录刷新丢失文件时清除；`activateReference()` 会把引用文件设为选择。
- `sendMessage()` 当前固定调用 `streamChat(sessionId, { message })`，因此选择状态未进入网络请求。
- 消息路由当前只把 `input.message` 传给 `ChatService.streamAnswer()`；`chatRequestSchema` 也只定义 `message`。
- `ChatService` 从持久化 Session 推导 Workspace，并调用 `retrieve(message, service, history, signal)`。
- `retrieval.ts` 当前将全部 ready 文件映射为 `knowledge_ids` 和 `knowledge_base_ids`；查询理解兼容重试通过展开同一 input 保留范围；结果解析已有允许 ID 白名单。
- SDK 的 `KnowledgeRetrieveInput` 已包含 `knowledge_ids?: string[]`，`SearchApi.retrieve()` 会把输入原样发送到 `knowledge-retrieve`；现有 SDK 测试覆盖其序列化。
