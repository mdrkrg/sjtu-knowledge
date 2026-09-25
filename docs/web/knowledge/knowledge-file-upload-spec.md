# KB 文件上传与解析状态规格

- 状态：In Review
- 作者：Codex
- 日期：2026-07-21
- 审阅者：项目维护者
- 适用范围：`apps/web`、`@sjtu-knowledge/weknora-sdk`
- 相关文档：[`workspace-isolation-boundaries.md`](../workspace-isolation-boundaries.md)

> 本规格关于临时上传行、固定 2 秒轮询、10 分钟硬停止与手动重新检查的条款已被
> [`unified-file-lifecycle-spec.md`](./unified-file-lifecycle-spec.md) 取代；其余上传与解析契约仍有效。

## 1. 可行性结论

本需求可以使用当前 SDK 已提供的 API 完成，不需要修改 WeKnora 服务端协议：

| 能力 | SDK API | 结论 |
| --- | --- | --- |
| 上传文件到指定 KB | `client.knowledge.upload(knowledgeBaseId, { file, fileName })` | 已支持；发送 `multipart/form-data`，返回创建后的 `Knowledge` |
| 读取解析状态 | `client.knowledge.get(knowledgeId)` | 已支持；返回 `parse_status`、`enable_status`、`error_message` 等字段 |
| 列出 KB 内文件及状态 | `client.knowledge.list(knowledgeBaseId, ...)` | 已支持；当前应用目录接口已经使用 |
| 重新解析或取消解析 | `client.knowledge.reparse(id)` / `cancelParse(id)` | SDK 已支持，但不属于本规格范围 |
| 字节级上传进度 | 无 | SDK 基于 Fetch，当前不暴露上传字节进度事件；本规格只展示“上传中”，不得伪造百分比 |

WeKnora 的解析状态为 `pending`、`processing`、`finalizing`、`completed`、`failed`、`cancelled`。其中前三项为非终态，后三项为终态。上传成功只表示文件已被 WeKnora 接收并创建 Knowledge，不表示解析完成。

## 2. 背景与目标

当前资料侧栏已经按 Knowledge Base（以下简称 KB）分组显示文件，但上传按钮位于“左侧工作区”标题旁。点击后只显示“上传功能尚未接入 WeKnora 工作区”的占位文案；`createWorkspaceController` 中的上传方法同样为 no-op。入口位置会使用户误以为文件直接属于 Workspace，而 WeKnora 的真实资源归属是 `Workspace -> KB -> Knowledge`。

本功能的目标是让具有写权限的用户从某个 KB 目录旁直接选择本地文件，将文件真实上传到该 KB，并在同一目录中看到上传和后续解析状态。应用服务端作为同源代理，复用当前固定绑定 Workspace 的 SDK client；浏览器不直接持有 WeKnora 凭据。

成功标准：用户能明确选择目标 KB；上传响应中的 Knowledge 立即出现在该 KB；页面自动检查其解析状态直到终态；刷新页面或重新进入 Workspace 后，目录从 WeKnora 读取当前状态。

## 3. 术语与状态

- **Workspace**：产品层工作区；在 WeKnora wire protocol 中对应 Tenant。
- **KB**：Knowledge Base，文件上传的直接目标资源。
- **Knowledge**：WeKnora 中的一条知识记录；本规格只创建 `type = "file"` 的 Knowledge。
- **上传阶段**：浏览器请求尚未获得 WeKnora 创建结果，UI 显示“上传中”。
- **解析阶段**：WeKnora 已返回 Knowledge ID，UI 按 `parse_status` 显示和检查状态。
- **终态**：`completed`、`failed`、`cancelled`。

解析状态显示文案：

| `parse_status` | UI 文案 | 是否继续自动检查 |
| --- | --- | --- |
| `pending` | 待解析 | 是 |
| `processing` | 解析中 | 是 |
| `finalizing` | 解析收尾中 | 是 |
| `completed` | 解析完成 | 否 |
| `failed` | 解析失败 | 否 |
| `cancelled` | 解析已取消 | 否 |

`enable_status` 必须独立保留。`completed + enabled` 才是当前应用可检索的 ready 状态；`completed + disabled` 必须显示为“解析完成 · 未启用”，不得误报为可检索。

## 4. 功能需求

- **FR-1**：文件上传入口 **MUST** 位于每个 KB 目录标题旁，并通过可访问名称明确目标，例如“上传到课程资料”。
- **FR-2**：Workspace 级标题旁现有上传按钮及占位文案 **MUST** 被移除，避免产生 Workspace 直接持有文件的错误心智模型。
- **FR-3**：上传入口 **MUST** 仅在当前应用的 `canWriteWorkspace()` 返回 `true` 时展示；服务端 **MUST** 继续执行独立授权，不得把按钮可见性当作授权依据。
- **FR-4**：点击某个 KB 的上传入口 **MUST** 打开本地文件选择器，并允许一次选择一个或多个文件。
- **FR-5**：客户端 **MUST** 为每个已选文件创建独立上传请求；单个文件失败 **MUST NOT** 阻止其他文件完成。
- **FR-6**：客户端 **MUST** 使用 `multipart/form-data` 把原始 `File` 发到应用同源接口；文件内容 **MUST NOT** 转换为 Base64 或 JSON。
- **FR-7**：应用服务端 **MUST** 从经过严格校验的 `workspace_id` 和路由中的 `knowledgeBaseId` 确定目标，并确认目标 KB 属于请求 Workspace。
- **FR-8**：应用服务端 **MUST** 调用 `service.client.knowledge.upload(knowledgeBaseId, { file, fileName: file.name })` 完成真实上传，且 **MUST NOT** 手工设置 multipart `Content-Type` boundary。
- **FR-9**：服务端成功响应 **MUST** 返回 SDK 创建的 Knowledge 映射结果，包括 Knowledge ID、KB ID、文件信息、`parseStatus`、`enableStatus` 和解析错误字段。
- **FR-10**：收到上传成功响应后，客户端 **MUST** 立即把文件项加入目标 KB 目录并展开该目录，不等待全量目录刷新或解析完成。
- **FR-11**：上传成功且状态为非终态时，客户端 **MUST** 通过状态接口自动检查该 Knowledge；检查间隔不得短于 2 秒，同一 Knowledge 同时最多有一个状态请求。
- **FR-12**：每次状态响应 **MUST** 更新对应文件的 `parseStatus`、`enableStatus`、`errorMessage`、`updatedAt` 和 `processedAt`。
- **FR-13**：状态进入 `completed`、`failed` 或 `cancelled` 后，客户端 **MUST** 停止该文件的自动检查。
- **FR-14**：单个文件连续自动检查达到 10 分钟仍未进入终态时，客户端 **MUST** 停止自动检查、保留最后状态，并展示“重新检查”操作；该操作发起一次即时状态查询，非终态时重新开始 10 分钟检查窗口。
- **FR-15**：`failed` 状态存在非空 `errorMessage` 时，UI **MUST** 向用户展示该错误；不得只显示通用失败文案。
- **FR-16**：上传请求失败时，UI **MUST** 在目标 KB 下保留该文件的失败项和可读错误；失败项 **MUST NOT** 被当作已创建的 Knowledge，也 **MUST NOT** 启动解析状态检查。
- **FR-17**：切换 Workspace、移除对应文件项或销毁页面时，客户端 **MUST** 取消相关上传/状态请求或忽略其迟到响应；旧 Workspace 的响应 **MUST NOT** 写入新 Workspace 状态。
- **FR-18**：页面初次加载、刷新或重新进入 Workspace 时，现有文档目录 **MUST** 使用 WeKnora 返回的最新解析状态，不依赖浏览器内存中的上传记录。
- **FR-19**：状态接口 **MUST** 验证 Knowledge 的 `tenant_id` 等于请求 Workspace，且 `knowledge_base_id` 等于路由 KB；不匹配时按 not found 处理。
- **FR-20**：上游返回重复文件、文件过大、不支持格式、权限拒绝、超时或服务错误时，同源接口 **MUST** 返回对应的失败状态和可读消息，不得返回成功占位数据。

## 5. 非功能需求

- **NFR-SEC-1**：浏览器 **MUST NOT** 接收或存储 `WEKNORA_EMAIL`、`WEKNORA_PASSWORD`、JWT、refresh token 或 API Key；WeKnora 调用只能发生在应用服务端。
- **NFR-SEC-2**：每次上传和状态查询 **MUST** 经 `getWorkspaceService(workspaceId)` 重新验证 membership，并使用固定携带相同 `X-Tenant-ID` 的 Workspace-scoped client。
- **NFR-SEC-3**：服务端日志和错误响应 **MUST NOT** 包含文件二进制内容、认证头或上游凭据。
- **NFR-ISO-1**：Workspace A 与 B 的并发上传/状态查询 **MUST** 保持各自固定的 Tenant 上下文，响应不得跨 Workspace 合并。
- **NFR-PERF-1**：上传链路 **MUST** 保持 multipart 二进制传输，不得因 Base64 编码额外增加约 33% 载荷。
- **NFR-PERF-2**：状态轮询间隔 **MUST** 不短于 2 秒；终态、超时、Workspace 切换和页面销毁后不得继续发请求。
- **NFR-REL-1**：网络错误或一次状态检查失败 **MUST NOT** 抹去最后一次已确认的上游状态；UI 必须区分“解析失败”和“状态检查失败”。
- **NFR-A11Y-1**：每个上传按钮 **MUST** 可通过键盘触发，并具有包含 KB 名称的 `aria-label`；文件状态变化 **SHOULD** 通过 `aria-live="polite"` 宣告。
- **NFR-COMP-1**：本功能 **MUST NOT** 引入数据库迁移；Knowledge 与解析状态的权威来源仍是 WeKnora。
- **NFR-COMP-2**：应用 **MUST NOT** 显示虚构的字节上传百分比；SDK 未提供进度事件时只显示确定的阶段状态。

## 6. 用户流程与界面行为

1. 用户打开“文件”标签，看到 Workspace 中的 KB 目录。
2. 对可写 Workspace，每个 KB 名称右侧显示文件上传图标按钮；只读 Workspace 不显示。
3. 用户点击“上传到 {KB 名称}”，系统文件选择器打开。
4. 用户选择文件后，目标 KB 自动展开，每个文件出现独立“上传中”行。
5. 服务端逐文件调用 SDK 上传：
   - 成功：该行绑定返回的 Knowledge ID，并显示上游 `parse_status`；
   - 失败：该行显示“上传失败”和具体错误，其他文件不受影响。
6. 非终态文件每 2 秒查询一次状态；状态变化在原文件行更新，不创建重复行。
7. 终态行为：
   - `completed + enabled`：显示“解析完成 · 已启用”；
   - `completed + disabled`：显示“解析完成 · 未启用”；
   - `failed`：显示“解析失败”和 `errorMessage`；
   - `cancelled`：显示“解析已取消”。
8. 自动检查超过 10 分钟时停止并提供“重新检查”。刷新目录也会从 WeKnora 取得当前状态。

KB 标题行必须使用同级控件，不能把上传按钮嵌套在展开/收起按钮内：展开按钮控制目录，上传按钮只选择文件。上传操作不得意外切换目录折叠状态。

## 7. API 契约

### 7.1 上传单个文件

```http
POST /api/knowledge-bases/:knowledgeBaseId/documents?workspace_id=:workspaceId
Content-Type: multipart/form-data; boundary=<browser-generated>

file=<binary>
```

客户端多选时为每个文件发送一个请求。`workspaceId` 是十进制正整数文本；`knowledgeBaseId` 是非空路径段；表单必须且只能包含一个名为 `file` 的 `File`。

成功响应：`201 Created`

```ts
type ParseStatus =
  | "pending"
  | "processing"
  | "finalizing"
  | "completed"
  | "failed"
  | "cancelled";

interface KnowledgeFileStatus {
  id: string;
  knowledgeBaseId: string;
  name: string;
  fileType: string;
  sizeBytes: number;
  parseStatus: ParseStatus;
  enableStatus: string;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
  processedAt: string | null;
}
```

映射规则：

```ts
const result: KnowledgeFileStatus = {
  id: knowledge.id,
  knowledgeBaseId: knowledge.knowledge_base_id,
  name: knowledge.title || knowledge.file_name || knowledge.id,
  fileType: knowledge.file_type,
  sizeBytes: knowledge.file_size,
  parseStatus: knowledge.parse_status,
  enableStatus: knowledge.enable_status,
  errorMessage: knowledge.error_message,
  createdAt: knowledge.created_at,
  updatedAt: knowledge.updated_at,
  processedAt: knowledge.processed_at,
};
```

### 7.2 查询单个文件解析状态

```http
GET /api/knowledge-bases/:knowledgeBaseId/documents/:documentId/status?workspace_id=:workspaceId
```

服务端调用 `service.client.knowledge.get(documentId)`，完成 Workspace、KB 和 Knowledge 三者归属校验后返回：

```http
200 OK
Content-Type: application/json
```

响应体与 `KnowledgeFileStatus` 相同。该接口不返回文件内容或解析产物。

### 7.3 错误响应

```ts
interface ApiErrorResponse {
  success: false;
  error: string;
}
```

| HTTP 状态 | 场景 |
| --- | --- |
| `400` | `workspace_id` 非法、KB ID 为空、缺少 `file`、表单包含多个 `file`、上游拒绝文件大小或格式 |
| `403` | 已确认 Workspace membership，但当前身份无 KB 写权限 |
| `404` | Workspace 不可访问、KB 不属于 Workspace、Knowledge 不存在或归属不匹配 |
| `409` | WeKnora 判定文件重复或资源冲突 |
| `413` | 应用网关或运行时在到达业务处理前拒绝请求体大小 |
| `502` | WeKnora 返回无法映射的 5xx 或无效响应 |
| `504` | 调用 WeKnora 上传或状态查询超时 |

错误消息必须适合直接显示，但不得暴露凭据、认证头、文件内容、服务端堆栈或跨 Workspace 资源信息。

## 8. 数据模型

### 8.1 服务端响应模型 `KnowledgeFileStatus`

| 字段 | 类型 | 约束/来源 |
| --- | --- | --- |
| `id` | `string` | 必填；WeKnora Knowledge ID |
| `knowledgeBaseId` | `string` | 必填；必须等于目标路由 KB |
| `name` | `string` | `title -> file_name -> id` 回退 |
| `fileType` | `string` | WeKnora `file_type` |
| `sizeBytes` | `number` | 非负；WeKnora `file_size` |
| `parseStatus` | `ParseStatus` | 六态之一 |
| `enableStatus` | `string` | 至少支持 `enabled`、`disabled`；未知值原样保留 |
| `errorMessage` | `string` | 上游解析错误；可为空 |
| `createdAt` | `string` | 上游时间字符串 |
| `updatedAt` | `string` | 上游时间字符串 |
| `processedAt` | `string \| null` | 尚未完成时可为空 |

### 8.2 客户端临时上传模型

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `localId` | `string` | 浏览器生成；仅用于响应前区分同名文件 |
| `workspaceId` | `string` | 创建时固定，不随 UI 切换改变 |
| `knowledgeBaseId` | `string` | 用户点击的目标 KB |
| `name` | `string` | 本地 `File.name` |
| `sizeBytes` | `number` | 本地 `File.size` |
| `uploadState` | `"uploading" \| "uploaded" \| "failed"` | 传输阶段，不伪造百分比 |
| `knowledgeId` | `string \| null` | 上传成功后设置 |
| `parseStatus` | `ParseStatus \| null` | 上传响应前为 `null` |
| `enableStatus` | `string \| null` | 上传响应前为 `null` |
| `errorMessage` | `string` | 上传、解析或状态检查错误 |
| `pollStartedAt` | `number \| null` | 用于 10 分钟窗口 |
| `pollState` | `"idle" \| "polling" \| "paused"` | 保证单文档不重叠轮询 |

该模型只存在于前端内存。刷新后由现有目录接口返回的 `KnowledgeFileSummary` 重建文件列表，不持久化临时上传项。

## 9. 边界与错误场景

- **EC-1**：用户选择器取消或返回空文件列表时，不发送请求、不创建失败项。
- **EC-2**：多文件中一个文件被 WeKnora 拒绝时，仅该文件失败；其他请求继续。
- **EC-3**：WeKnora 返回 409 重复文件时，显示上游冲突消息，不用本地假记录冒充已有 Knowledge。
- **EC-4**：上传响应已创建 Knowledge，但返回的 `tenant_id` 或 `knowledge_base_id` 与请求不符时，服务端按 502 处理并记录不含敏感内容的归属异常；客户端不得接纳该记录。
- **EC-5**：上传成功响应直接为终态时，不启动轮询。
- **EC-6**：状态检查临时网络失败时，保留最后确认状态并显示“状态检查失败”；用户可重新检查。不得改写为 `parseStatus = failed`。
- **EC-7**：状态检查返回 404 时，停止轮询并显示资源不可用；不得从其他 KB 搜索同 ID 作为回退。
- **EC-8**：用户在请求进行中切换 Workspace 时，旧请求可以在网络层完成，但结果必须被取消或丢弃。
- **EC-9**：同名不同内容文件由 WeKnora 文件哈希和冲突规则决定；客户端不得仅按文件名提前判重。
- **EC-10**：0 字节文件、未知 MIME、扩展名与 MIME 不一致时，客户端不得猜测支持性；原样提交，由 WeKnora 给出权威结果。
- **EC-11**：上游配置的 `MAX_FILE_SIZE_MB` 是文件大小权威限制；应用若受更小的部署网关限制，必须通过 413 明确暴露，不能静默截断。
- **EC-12**：`completed + disabled` 不得被 UI 标记为 ready，也不得参与当前只检索 enabled 文件的聊天流程。
- **EC-13**：KB 目录折叠时发起上传，目录必须展开以展示上传项；上传按钮点击本身不得先触发展开按钮。
- **EC-14**：页面刷新导致内存轮询消失时，目录加载必须从 WeKnora 读取最新状态；不要求恢复原 10 分钟计时器。

## 10. 验收标准

### AC-1：入口归属正确（FR-1、FR-2、NFR-A11Y-1）

Given 当前 Workspace 存在 KB “课程资料”且用户具有写权限，When 文件目录渲染完成，Then “课程资料”目录标题旁存在可键盘触发且 `aria-label="上传到课程资料"` 的上传按钮，And Workspace 标题旁不存在上传按钮或上传占位文案。

### AC-2：只读用户不能发起上传（FR-3、NFR-SEC-2）

Given `canWriteWorkspace()` 为 `false`，When KB 目录渲染完成，Then UI 不显示任一 KB 上传按钮，And 直接调用上传接口仍由服务端授权并返回非成功响应。

### AC-3：文件真实上传到所选 KB（FR-4、FR-6、FR-7、FR-8、FR-9）

Given 用户在 Workspace `1` 中点击 KB `kb-a` 的上传按钮并选择 `notes.pdf`，When 上传请求完成，Then 应用向同源上传接口发送包含原始 `File` 的 multipart 请求，And 服务端使用绑定 Workspace `1` 的 SDK client 调用 `knowledge.upload("kb-a", { file, fileName: "notes.pdf" })`，And 返回 201 与真实 Knowledge ID。

### AC-4：多文件结果相互隔离（FR-5、FR-16）

Given 用户一次选择 `a.pdf` 和 `b.pdf`，且上游只拒绝 `a.pdf`，When 两个上传请求结束，Then `a.pdf` 显示上传失败及上游错误，And `b.pdf` 显示其真实 Knowledge 状态并继续解析检查。

### AC-5：上传成功后立即显示状态（FR-10、FR-12）

Given SDK 上传返回 Knowledge `doc-1` 且 `parse_status = "processing"`，When 客户端收到响应，Then 目标 KB 自动展开并只出现一个 `doc-1` 文件项，And 该项显示“解析中”及返回的 `enable_status`。

### AC-6：自动检查直到完成（FR-11、FR-12、FR-13、NFR-PERF-2）

Given `doc-1` 依次返回 `processing`、`finalizing`、`completed`，When 自动状态检查运行，Then 请求间隔不短于 2 秒且不重叠，And UI 依次显示“解析中”“解析收尾中”“解析完成”，And `completed` 后不再发出状态请求。

### AC-7：解析失败展示权威错误（FR-13、FR-15）

Given 状态接口返回 `parseStatus = "failed"` 和 `errorMessage = "unsupported parser"`，When 客户端更新文件项，Then 文件显示“解析失败”和“unsupported parser”，And 自动检查停止。

### AC-8：状态检查失败不冒充解析失败（NFR-REL-1、EC-6）

Given 文件最后确认状态为 `processing`，When 下一次状态请求因网络错误失败，Then 文件仍保留 `processing`，And UI 显示“状态检查失败”，And 不显示 `parseStatus = failed`。

### AC-9：超时后可手动恢复检查（FR-14）

Given 文件已自动检查 10 分钟且仍为 `processing`，When 10 分钟窗口结束，Then 自动请求停止并显示“重新检查”，And 用户触发后立即查询一次，And 返回非终态时开始新的检查窗口。

### AC-10：跨 Workspace 迟到响应被丢弃（FR-17、NFR-ISO-1）

Given Workspace A 的上传或状态请求尚未完成，When 用户切换到 Workspace B 后 A 的响应返回，Then B 的 KB 和文件状态不发生变化，And B 的后续请求只使用 `X-Tenant-ID: B`。

### AC-11：服务端拒绝资源归属不匹配（FR-7、FR-19、NFR-SEC-2）

Given Knowledge `doc-a` 不属于请求 Workspace 或路由 KB，When 客户端查询其状态，Then 服务端返回 404，And 响应不暴露该 Knowledge 的真实 Workspace、KB 或状态。

### AC-12：刷新后状态来自 WeKnora（FR-18、NFR-COMP-1）

Given 文件上传后解析状态已在 WeKnora 从 `processing` 变为 `completed`，When 用户刷新页面，Then 目录接口返回并显示 `completed`，And 不依赖刷新前的浏览器内存记录或本地数据库。

### AC-13：完成但未启用不标记为可检索（FR-12、EC-12）

Given 状态接口返回 `parseStatus = "completed"` 且 `enableStatus = "disabled"`，When UI 更新文件项，Then 显示“解析完成 · 未启用”，And 文件状态不映射为 ready。

### AC-14：SDK 不支持上传进度时不伪造（NFR-COMP-2）

Given 文件请求尚未收到响应，When UI 展示该文件，Then 只显示“上传中”，And 不显示基于定时器或固定步长生成的百分比。

### AC-15：上游错误按失败响应返回（FR-20、EC-2、EC-3、EC-11）

Given WeKnora 对上传请求返回文件过大、格式不支持、重复文件、权限拒绝或服务错误，When 应用服务端处理该响应，Then 同源接口返回对应的非 2xx 状态和可读错误，And 不返回成功 Knowledge 记录，And 客户端仅将当前文件标记为上传失败，不启动解析状态检查。

## 11. 实现与验证范围

规格获批后的实现至少涉及：

- `apps/web/src/routes/api/knowledge-bases/[knowledgeBaseId]/documents/index.ts`：multipart 上传代理；
- `apps/web/src/routes/api/knowledge-bases/[knowledgeBaseId]/documents/[documentId]/status.ts`：状态查询代理；
- `apps/web/src/server/weknora/client.ts`：KB/Knowledge 归属校验与响应映射；
- `apps/web/src/shared/contracts.ts`：`KnowledgeFileStatus` 契约；
- `apps/web/src/features/workspace/api.ts`：同源上传和状态调用；
- `apps/web/src/features/workspace/createWorkspaceController.ts`：上传队列、状态更新、轮询取消和迟到响应隔离；
- `apps/web/src/features/workspace/components/LibraryPanel.tsx`：KB 级上传入口及状态展示；
- 现有 route、service、controller 与 UI 测试：覆盖 AC-1 至 AC-15 中对应层级。

验证必须包含：真实 `FormData` 形状、SDK 调用的 KB ID 与文件名、Workspace/KB/Knowledge 归属拒绝、六态映射、终态停止轮询、10 分钟暂停、Workspace 切换取消，以及浏览器中 KB 级入口和状态更新流程。

## 12. 非目标

- **OS-1**：不实现 URL 导入或手工 Markdown Knowledge 创建；SDK 虽支持，但用户本次要求是文件上传。
- **OS-2**：不实现解析参数、标签、多模态开关或 `process_config` 编辑；上传沿用 WeKnora 默认配置。
- **OS-3**：不实现重新解析、取消解析、删除、移动或批量管理。
- **OS-4**：不实现字节级上传百分比；当前 SDK/Fetch 契约没有该能力。
- **OS-5**：不在应用数据库中复制文件内容或解析状态。
- **OS-6**：不修改 WeKnora 的文件大小、格式支持、重复检测或解析器规则；这些由上游部署配置决定。
- **OS-7**：不通过轮询下载解析产物；本规格只检查 Knowledge 元数据中的解析状态。
- **OS-8**：不新增 Workspace 级上传入口或“未指定 KB”的自动分配逻辑。

## 13. 规格依据

- 当前 UI：`apps/web/src/features/workspace/components/LibraryPanel.tsx` 的上传按钮位于 Workspace 标题旁，点击仅显示占位文案；同文件中的目录按 `knowledgeBaseId` 分组。
- 当前控制器：`apps/web/src/features/workspace/createWorkspaceController.ts` 的 `addUploads`、`removeUpload`、`approveUpload` 等方法为 no-op。
- 当前目录服务：`apps/web/src/server/weknora/client.ts` 已使用 `knowledgeBases.list()` 和 `knowledge.list()` 构建 KB 文件目录，并映射 `parse_status`。
- SDK 上传：`packages/weknora-sdk/src/knowledge.ts` 的 `KnowledgeApi.upload()` 接收 `Blob`、文件名和解析选项，构建 multipart 并调用 `/knowledge-bases/:id/knowledge/file`。
- SDK 状态：同文件的 `KnowledgeApi.get()` 调用 `/knowledge/:id`，`Knowledge` 类型包含完整六态、`enable_status`、`processed_at` 与 `error_message`。
- WeKnora 官方 API：https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md 说明上传成功后解析异步执行，并定义六种 `parse_status`；重复文件返回 409，大小限制由 `MAX_FILE_SIZE_MB` 控制。
