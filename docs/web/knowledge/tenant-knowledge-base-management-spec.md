# 规格：WeKnora 租户与知识库前端管理

**规格编号：** SPEC-TKB-001
**作者：** 项目工程团队
**日期：** 2026-07-23
**修订日期：** 2026-07-28
**状态：** Approved
**评审人：** 项目工程团队
**相关规格：** [`workspace-isolation-boundaries.md`](../workspace-isolation-boundaries.md)、[`auth-guide.md`](../../weknora/auth-guide.md)

## 1. 背景与目标

当前 Web 应用将 WeKnora Tenant 映射为产品层的 Workspace。前端能够读取当前账号可访问的 Workspace、切换 Workspace、查看其中的知识库和文件，并向已有知识库上传文件。服务端通过 WeKnora SDK 登录配置账号，复核 membership，创建固定 Workspace 上下文的 service，并对知识库和文档归属进行校验。

当前前端没有知识库的创建、修改、删除和置顶入口，也没有把知识库详情、处理统计和权限呈现为明确的管理对象。WeKnora SDK 已提供知识库 CRUD、置顶、复制及部分文档生命周期能力，但 Web 服务层只代理了目录、文件上传和文件状态查询。

本规格定义：

1. 必须保持的 Tenant/Workspace 查看、切换和隔离边界；
2. Workspace 删除的活动上下文约束与失败语义；
3. 第一阶段知识库管理的可观察行为、权限和 API 契约；
4. 文件上传作为现有能力的兼容边界；
5. 其余尚不能实施的 Tenant 生命周期和成员管理范围。

## 2. 术语与角色

| 产品术语 | WeKnora 术语 | 含义 |
| --- | --- | --- |
| Workspace | Tenant | 前端展示和选择的租户上下文；WeKnora 请求仍使用 `tenant_id` 与 `X-Tenant-ID` |
| 知识库 | Knowledge Base | Tenant 内承载知识文档和处理配置的资源 |
| 文件/知识 | Knowledge | 知识库中的文件、URL 或手工内容记录 |
| 所有者 | `owner` | 可管理 Workspace 和知识库的角色 |
| 读写者 | `editor` | 可写入已有资源，但不得执行所有者专属操作 |
| 只读者 | `viewer` | 只能读取被授权资源 |

## 3. 当前能力基线

以下能力在规格实施后必须继续成立：

- `GET /api/workspaces` 返回当前账号的用户摘要、可访问 Workspace、活动 Workspace、`tenantRequired`、`canCreateWorkspace` 和 `authMethod`。
- `POST /api/workspaces/switch` 只允许切换到当前账号具有 membership 的 Workspace。
- 切换成功后，前端才可以更新 `activeWorkspaceId` 并加载目标 Workspace 数据。
- 文档目录按请求中的 `workspace_id` 加载，服务端必须重新验证 membership。
- 知识库、文档和处理状态必须验证与请求 Workspace 的归属一致。
- Workspace A 与 Workspace B 的并发请求不得共享可变的 Workspace 上下文。
- `viewer` 不得上传文件或执行任何写操作；`owner` 和 `editor` 可以向已有知识库上传文件。

## 4. 功能需求

### 4.1 Tenant/Workspace 访问与切换

- **FR-1：** 系统 MUST 将 WeKnora Tenant 以 Workspace 形式展示，并保留其 ID、名称、描述、状态、业务类型、存储配额、已用存储、角色和时间字段。
- **FR-2：** 系统 MUST 在每次 Workspace 业务请求前验证当前账号对请求 Workspace 的 membership；缓存 service MUST NOT 绕过该验证。
- **FR-3：** 系统 MUST 只在切换接口成功且返回的 Tenant ID 与请求 ID 一致后更新前端活动 Workspace。
- **FR-4：** Workspace 切换失败时，系统 MUST 保留原活动 Workspace，且 MUST NOT 加载失败目标 Workspace 的任何目录、会话或卡片数据。
- **FR-5：** Workspace-scoped WeKnora client MUST 在其生命周期内固定使用对应 Workspace ID 和一致的 `X-Tenant-ID`。
- **FR-6：** 系统 MUST 根据 Workspace 角色控制写操作：`owner`、`editor` 可写，`viewer` 只读；前端控制不得替代服务端授权。
- **FR-7：** `canCreateWorkspace` MAY 继续作为能力信息展示，但在没有已确认的创建接口前，系统 MUST NOT 展示一个实际不可用的“创建 Workspace”操作。


### 4.2 知识库目录与详情

- **FR-8：** 系统 MUST 提供当前 Workspace 的知识库列表，并过滤掉 `tenant_id` 不等于请求 Workspace 的结果。
- **FR-9：** 知识库列表项 MUST 至少展示 `id`、名称、类型、描述、置顶状态、知识数量、Chunk 数量、处理中数量、当前用户权限、创建时间和更新时间（上游返回时）。
- **FR-10：** 系统 MUST 支持打开单个知识库详情；详情请求必须再次验证知识库属于请求 Workspace。
- **FR-11：** 知识库配置编辑界面 MUST 只提交规格允许的可变字段，不得把 `type` 当作可变字段提交。

### 4.3 知识库创建与修改

- **FR-12：** `owner` 和 `editor` MUST 能在其有权写入的 Workspace 中创建知识库；`viewer` MUST 被拒绝。
- **FR-13：** 创建知识库时，名称 MUST 去除首尾空白且长度为 1 至 120 个字符；类型 MUST 为 `document` 或 `faq`，默认值为 `document`。
- **FR-14：** 创建知识库成功后，系统 MUST 将返回资源加入当前 Workspace 列表，并以服务端返回值作为资源 ID、名称和配置的权威来源。
- **FR-15：** 有权用户 MUST 能修改知识库名称、描述及上游明确允许的配置字段；修改成功后界面 MUST 展示服务端返回的完整结果。
- **FR-16：** 更新请求 MUST 拒绝空名称、超过 120 个字符的名称和不支持的类型值，并在调用 WeKnora 前返回 400。
- **FR-17：** 系统 MUST 支持切换当前用户对知识库的置顶状态；置顶状态只能作用于当前认证用户，不得被解释为全租户排序设置。

### 4.4 知识库删除

- **FR-18：** 只有 Workspace `owner` 能删除知识库；`editor` 和 `viewer` MUST 被拒绝。
- **FR-19：** 删除操作 MUST 要求前端二次确认，并明确提示知识库中的知识可能同时被删除。
- **FR-20：** 删除成功后，系统 MUST 从当前列表移除该知识库及其文件；删除失败时 MUST 保留现有界面数据并显示可读错误。
- **FR-21：** 删除请求 MUST 在服务端验证知识库属于请求 Workspace；跨 Workspace ID、未知 ID 或失效 membership MUST 对外表现为拒绝或 not found，不得泄露资源存在性。

### 4.5 文件入口兼容

- **FR-22：** 系统 MUST 保留向已有知识库上传本地文件的能力，并继续显示上传、解析、启用、失败和状态检查结果。
- **FR-23：** 文件上传 MUST 只允许 `owner` 和 `editor`，且服务端 MUST 在上传前后分别验证知识库和返回知识记录的 Tenant/Knowledge Base 归属。
- **FR-24：** 知识库被删除、Workspace 被切换或组件被销毁时，前端 MUST 停止该 Workspace 的未完成状态轮询，不得把异步结果写入另一个 Workspace。

### 4.6 错误与刷新

- **FR-25：** 前端 MUST 区分校验错误、无权限、资源不存在、冲突、上游网关错误和超时，并显示不依赖内部堆栈的用户可读信息。
- **FR-26：** 创建、更新、删除或置顶成功后，系统 MUST 以服务端响应更新状态；若响应无法安全映射到当前 Workspace，系统 MUST 放弃本地更新并重新加载目录。
- **FR-27：** 请求失败不得把当前 Workspace、当前知识库或权限状态静默替换为其他 Workspace 的数据。

### 4.7 Workspace 删除

- **FR-28：** 只有目标 Workspace 的 `owner` 能删除该 Workspace；其他角色 MUST 被服务端拒绝。前端隐藏或禁用操作不得替代服务端授权。
- **FR-29：** 系统 MUST 禁止删除当前认证会话的活动 Workspace。服务端 MUST 以删除请求内 `auth.me().tenant.id` 与目标 Workspace ID 的相等性作为权威判断，不得依赖浏览器状态。
- **FR-30：** 删除活动 Workspace MUST 在调用 WeKnora 删除接口之前返回 `409 ACTIVE_WORKSPACE_DELETE_FORBIDDEN`，错误 MUST 为非重试错误，并提示用户先切换到另一个 Workspace。
- **FR-31：** 删除非活动 Workspace 时，服务端 MUST 使用固定到目标 Workspace 的 client 调用一次上游删除；删除成功后 MUST NOT 自动切换到 fallback Workspace，也 MUST NOT 改写当前会话 token。
- **FR-32：** 前端 MUST 禁用当前活动 Workspace 的删除操作并说明“请先切换到其他 Workspace”；对非活动 Workspace，删除操作 MUST 要求二次确认。服务端规则仍为最终约束。
- **FR-33：** Workspace 删除接口只有在上游删除成功返回后才能报告成功。上游删除失败时 MUST 保留当前活动 Workspace 和会话 token，不得尝试 fallback 切换。

## 5. 非功能需求

### 安全

- **NFR-S1：** 所有知识库管理 API MUST 通过服务端 WeKnora session 调用；浏览器 MUST NOT 接触 `WEKNORA_PASSWORD`、refresh token 或上游管理凭据。
- **NFR-S2：** 每个 Workspace 管理请求 MUST 重新执行 membership 校验，并使用固定的 Workspace-scoped service。
- **NFR-S3：** 服务端 MUST 校验资源归属，不能仅依赖前端传入的 `workspace_id`、KB ID 或角色。
- **NFR-S4：** 知识库管理 API MUST NOT 在错误消息中返回凭据、Authorization header、内部堆栈或其他 Workspace 的资源详情。

### 性能与可靠性

- **NFR-P1：** 非上传知识库管理请求在上游已返回的前提下，Web 代理额外处理时间的 p95 SHOULD 不超过 1000 ms。
- **NFR-P2：** 知识库列表 MUST 使用单次列表请求返回分页或上游已定义的完整列表；不得通过每个列表项的无界串行请求获取基本字段。
- **NFR-R1：** 异步上传状态轮询 MUST 在切换 Workspace、删除知识库和组件销毁时可取消，且取消后不得更新已失效状态。
- **NFR-R2：** 上游 401、403、404、409、413、408 和网关错误 MUST 映射为稳定的 Web 错误状态，不得默认降级到无 Workspace 上下文。
- **NFR-R3：** Workspace 删除 MUST 是单个上游删除请求，不得把 fallback 切换作为成功条件。应用 MUST NOT 通过“先删除、后切换”模拟原子操作。
- **NFR-R4：** `ACTIVE_WORKSPACE_DELETE_FORBIDDEN` MUST 为稳定、非重试的业务冲突；客户端和测试清理程序 MUST 先成功切换到保留 Workspace，再另行删除原 Workspace。

### 可访问性

- **NFR-A1：** 创建、编辑和删除确认界面的每个输入 MUST 有关联的可访问名称。
- **NFR-A2：** 所有知识库管理操作 MUST 可通过键盘完成，并提供焦点可见状态。
- **NFR-A3：** 错误、保存中、成功和删除确认状态 MUST 通过可访问的状态或 alert 语义暴露。

## 6. 验收标准

### AC-1：加载 Workspace 目录（FR-1、FR-2）

- **Given** 当前账号属于 Workspace A 和 B
- **When** 前端请求 `GET /api/workspaces`
- **Then** 响应只包含当前账号可访问的 Workspace，且每项包含角色和基础元数据。

### AC-2：成功切换 Workspace（FR-3、FR-5）

- **Given** 当前活动 Workspace 为 A，账号属于 B
- **When** 前端提交 `POST /api/workspaces/switch`，请求 `workspace_id` 为 B
- **Then** 服务端验证 membership 和 `auth.me().tenant.id`，成功返回 B，前端随后只使用 B 加载数据。

### AC-3：切换失败保持原状态（FR-4、FR-27）

- **Given** 当前活动 Workspace 为 A，账号不属于 B
- **When** 前端请求切换到 B
- **Then** 接口返回拒绝，活动 Workspace 仍为 A，且不会发出 B 的目录加载请求。

### AC-4：并发租户隔离（FR-2、FR-5、NFR-S2）

- **Given** A 和 B 都有有效的 Workspace service
- **When** A、B 的知识库请求并发执行
- **Then** A 的每个上游请求携带 `X-Tenant-ID: A`，B 的每个上游请求携带 `X-Tenant-ID: B`，且两者不共享可变 Workspace provider。

### AC-5：角色写权限（FR-6、NFR-S3）

- **Given** 当前账号分别以 `owner`、`editor` 和 `viewer` 访问同一类管理操作
- **When** 用户提交写请求
- **Then** `owner`、`editor` 只执行规格允许的写操作，`viewer` 收到 403，且服务端独立校验权限。

### AC-6：知识库列表过滤（FR-8、FR-9、NFR-S3、NFR-P2）

- **Given** WeKnora 列表响应包含属于 A 和 B 的知识库
- **When** 请求 Workspace A 的知识库列表
- **Then** 响应只包含 A 的知识库，通过一次列表调用提供可用摘要字段，且不为每个列表项发起无界串行详情请求。

### AC-7：知识库详情归属（FR-10）

- **Given** 知识库 K 属于 Workspace A
- **When** A 请求 K 的详情
- **Then** 服务端返回 K 的完整可用详情；B 请求同一 ID 时返回 404 或拒绝且不返回 K 的字段。

### AC-8：创建知识库成功（FR-12、FR-13、FR-14）

- **Given** 当前账号在 Workspace A 具有 `owner` 或 `editor` 角色
- **When** 提交合法名称和类型创建知识库
- **Then** 服务端调用 WeKnora 创建接口，返回 201 和服务端知识库对象，前端将该对象加入 A 的列表。

### AC-9：创建知识库权限拒绝（FR-12、FR-27、NFR-S3）

- **Given** 当前账号在 Workspace A 具有 `viewer` 角色
- **When** 提交创建知识库请求
- **Then** 返回 403，不调用 WeKnora 创建接口，现有列表保持不变。

### AC-10：编辑知识库（FR-11、FR-15、FR-16、FR-26）

- **Given** 当前用户具有编辑目标知识库的权限
- **When** 提交合法名称或描述更新
- **Then** 请求不包含不可变的 `type`，服务端返回更新后的对象，前端以该对象替换旧状态；空名称和超长名称在上游调用前返回 400。

### AC-11：置顶状态（FR-17、FR-26）

- **Given** 当前用户可以访问知识库 A
- **When** 提交置顶切换请求
- **Then** 只改变当前用户对 A 的置顶状态，并用上游返回值更新界面。

### AC-12：删除确认和权限（FR-18、FR-19、FR-20）

- **Given** 当前用户为 Workspace owner
- **When** 用户确认删除知识库 A
- **Then** 服务端验证归属并删除 A，前端移除 A 及其文件；用户取消确认时不得发起删除请求。

### AC-13：非 owner 不得删除（FR-18、FR-21）

- **Given** 当前用户为 owner 以外的 Workspace 角色
- **When** 请求删除知识库
- **Then** 返回 403，知识库仍显示在列表中。

### AC-14：上传能力和归属校验（FR-22、FR-23）

- **Given** `owner` 或 `editor` 向 Workspace A 的知识库上传文件
- **When** 上游返回的知识记录属于 A 和目标知识库
- **Then** 前端显示上传与解析状态；若记录属于其他 Tenant 或知识库，服务端返回网关错误且前端不得加入该记录。

### AC-15：异步状态隔离（FR-24、NFR-R1）

- **Given** Workspace A 有正在轮询的文件处理任务
- **When** 用户切换到 Workspace B、删除目标知识库或销毁工作区控制器
- **Then** A 的轮询被取消，后续 A 的响应不得修改 B 或已销毁控制器的状态。

### AC-16：上游错误映射（FR-25、NFR-R2、NFR-S4）

- **Given** WeKnora 返回 403、404、409、408 或不可识别的网关错误
- **When** 前端调用知识库管理接口
- **Then** Web 层返回对应稳定状态或 502/504，界面显示用户可读错误，响应不包含凭据和内部堆栈。

### AC-17：服务端凭据隔离（NFR-S1、NFR-S4）

- **Given** 浏览器执行任一知识库管理流程
- **When** 检查浏览器请求、响应和构建产物
- **Then** 其中不包含 `WEKNORA_PASSWORD`、refresh token、Authorization header 或上游管理凭据。

### AC-18：代理处理开销（NFR-P1）

- **Given** 上游请求开始和结束时间可测量
- **When** 对非上传知识库管理请求进行代表性负载测量
- **Then** Web 代理在上游耗时之外的额外处理时间 p95 不超过 1000 ms，或记录未满足该 SHOULD 要求的书面理由。

### AC-19：管理表单可访问性（NFR-A1、NFR-A2、NFR-A3）

- **Given** 用户仅使用键盘和可访问性树操作创建、编辑与删除确认界面
- **When** 完成合法提交并触发一次校验错误
- **Then** 所有输入和按钮具有可访问名称、焦点始终可见且顺序合理，保存状态和错误通过 status 或 alert 语义暴露。

### AC-20：不可用的 Tenant 创建入口（FR-7、OS-1）

- **Given** `can_create_tenant` 为 true，但上游没有已确认且已代理的 Tenant 创建契约
- **When** 用户查看 Workspace 管理区域
- **Then** 界面不得显示可提交的“创建 Workspace”按钮；可以显示能力状态或说明该操作尚未开放。

### AC-21：禁止删除活动 Workspace（FR-29、FR-30、FR-32、NFR-R4）

- **Given** 当前认证会话的活动 Workspace 为 A，当前用户是 A 的 `owner`
- **When** 用户或测试清理程序请求 `DELETE /api/workspaces/A`
- **Then** 服务端返回 `409 ACTIVE_WORKSPACE_DELETE_FORBIDDEN` 且 `retryable: false`，不调用 WeKnora Tenant 删除或 Workspace 切换接口；前端禁用该操作并提示先切换。

### AC-22：删除非活动 Workspace（FR-28、FR-31、FR-33、NFR-R3）

- **Given** 当前认证会话的活动 Workspace 为 A，当前用户也是 Workspace B 的 `owner`
- **When** 用户确认删除 B
- **Then** 服务端以固定到 B 的 client 调用一次 WeKnora Tenant 删除；成功后返回成功，活动 Workspace、session token 和 A 的界面状态保持不变，且不调用 Workspace 切换接口。

### AC-23：安全的测试清理顺序（FR-29、NFR-R4）

- **Given** 测试上下文需要删除当前活动 Workspace A，且存在不在本轮删除范围内的保留 Workspace B
- **When** 清理程序先切换到 B 并验证切换成功，再请求删除 A
- **Then** 删除 A 成功；若切换 B 失败，清理程序报告切换失败和 A 的资源 ID，且不得请求删除 A。

## 7. 边界场景与错误场景

- **EC-1：** 请求缺少、格式错误、为零、负数或超出安全整数范围的 `workspace_id`，服务端 MUST 在访问 WeKnora 前返回 400。
- **EC-2：** membership 在 service 缓存后被撤销，下一次请求 MUST 重新校验并失败，不得继续读取缓存 service 的业务数据。
- **EC-3：** 知识库 ID 不存在、属于其他 Tenant 或属于其他请求 Workspace，服务端 MUST 返回 not found 或拒绝，且不得返回跨 Tenant 详情。
- **EC-4：** WeKnora 创建成功但响应中的 `tenant_id` 不匹配请求 Workspace，服务端 MUST 抛弃响应并返回 502；前端不得乐观插入资源。
- **EC-5：** 删除知识库时上游返回 409，前端 MUST 保留列表项并提示资源仍有依赖或正在处理。
- **EC-6：** 用户重复提交创建、更新或删除，界面 MUST 在请求进行期间禁用同一资源的重复操作。
- **EC-7：** 用户在列表请求期间切换 Workspace，旧响应到达后 MUST 被丢弃，不能覆盖新 Workspace 的列表。
- **EC-8：** 上游请求超时或返回未知 5xx，服务端 MUST 返回 504 或 502；不得返回空列表作为成功结果。
- **EC-9：** 当前 Workspace 没有知识库，界面 MUST 显示空状态和可用操作（仅在角色允许时）。
- **EC-10：** 知识库名称包含首尾空白、空字符串或超过 120 个字符，服务端 MUST 在调用上游前拒绝。
- **EC-11：** 知识库删除成功后仍有旧文件状态轮询响应到达，前端 MUST 忽略该响应。
- **EC-12：** WeKnora 返回未识别的角色或 `my_permission`，前端 MUST 默认按只读处理，服务端仍以 WeKnora 授权为准。
- **EC-13：** 当前活动 Workspace 与目标删除 Workspace 相同，即使用户为 `owner` 且存在其他 membership，服务端仍 MUST 返回 `409 ACTIVE_WORKSPACE_DELETE_FORBIDDEN`，不得自动选择 fallback。
- **EC-14：** 删除非活动 Workspace 时，当前活动 Workspace 在上游仍有效；删除成功后服务端 MUST NOT 发出 `/auth/switch-tenant` 请求。
- **EC-15：** 删除前的活动 Workspace 校验与删除请求属于同一应用请求，但不构成跨上游事务；若上游 DELETE 的响应结果因网络中断而未知，服务端 MUST 按网关错误报告，不得声称已回滚，也不得自动重放非幂等后置动作。
- **EC-16：** 账号只有一个 Workspace 时，该 Workspace 必然是活动 Workspace，因而 MUST NOT 通过普通应用会话删除；最终 Tenant 回收需要独立的上游管理能力，不得清空或伪造本地 token 绕过规则。

## 8. API 契约

### 8.1 现有 Workspace API

```ts
type WorkspaceIdText = string; // 十进制正整数文本

type WorkspaceRole = "owner" | "editor" | "viewer" | string;

interface WorkspaceRecord {
  id: string;
  name: string;
  description: string;
  status: string;
  role: WorkspaceRole;
  business: string;
  storageQuota: number;
  storageUsed: number;
  createdAt: string;
  updatedAt: string;
}

interface WorkspaceDirectory {
  user: {
    id: string;
    username: string;
    email: string;
    avatar: string;
    canAccessAllWorkspaces: boolean;
    isSystemAdmin: boolean;
  };
  activeWorkspaceId: string | null;
  workspaces: WorkspaceRecord[];
  tenantRequired: boolean;
  canCreateWorkspace: boolean;
}

interface WorkspaceBootstrap extends WorkspaceDirectory {
  /** 会话建立来源，仅用于展示与条件渲染，不是授权边界。 */
  authMethod: "password" | "oauth" | "lti";
}

interface SwitchWorkspaceRequest {
  workspace_id: number;
}
```

Workspace 删除接口契约：

```ts
// DELETE /api/workspaces/:workspaceId
// 200: { success: true; data: null }
// 403 WORKSPACE_FORBIDDEN: 当前用户不是目标 Workspace owner
// 404 WORKSPACE_NOT_FOUND: 目标不可见或 membership 已失效
// 409 ACTIVE_WORKSPACE_DELETE_FORBIDDEN: 目标是当前认证会话的活动 Workspace
```

成功删除非活动 Workspace 不改变 `activeWorkspaceId`，也不返回 fallback Workspace。调用方若要删除当前 Workspace，必须先单独调用切换接口并等待其成功。

### 8.2 知识库摘要与详情

```ts
type KnowledgeBaseType = "document" | "faq";
type KnowledgeBasePermission = "viewer" | "editor";

interface KnowledgeBaseSummary {
  id: string;
  name: string;
  type: KnowledgeBaseType;
  description: string;
  tenant_id: number;
  is_temporary?: boolean;
  is_pinned?: boolean;
  pinned_at?: string | null;
  knowledge_count?: number;
  chunk_count?: number;
  processing_count?: number;
  my_permission?: KnowledgeBasePermission;
  created_at: string;
  updated_at: string;
}

interface KnowledgeBaseDetail extends KnowledgeBaseSummary {
  chunking_config?: Record<string, unknown>;
  image_processing_config?: Record<string, unknown>;
  embedding_model_id?: string;
  summary_model_id?: string;
  vlm_config?: Record<string, unknown>;
  asr_config?: Record<string, unknown>;
  extract_config?: Record<string, unknown> | null;
  faq_config?: Record<string, unknown> | null;
  question_generation_config?: Record<string, unknown> | null;
  storage_provider_config?: Record<string, unknown> | null;
  storage_config?: Record<string, unknown>;
  vector_store_id?: string;
  vector_store_name?: string;
  vector_store_source?: string;
  vector_store_engine_type?: string;
  vector_store_status?: string;
  share_count?: number;
}
```

### 8.3 知识库管理 API

所有以下请求都必须携带 `workspace_id` query 参数。服务端 MUST 将该参数解析为正整数、复核 membership，并验证资源归属。

```ts
interface CreateKnowledgeBaseRequest {
  name: string; // trim 后 1..120 个字符
  description?: string;
  type?: KnowledgeBaseType; // 默认 document；仅创建时可设置
}

interface UpdateKnowledgeBaseRequest {
  name?: string;
  description?: string;
}
```

第一阶段知识库 Web API 只接受以上基础字段。`owner` 与 `editor` 可创建、编辑、置顶及上传；只有 `owner` 可删除知识库。除 8.1 明确定义的 Workspace 删除外，不得提交或代理 Chunk、模型、存储、配置、复制、迁移、标签、其他 Tenant 生命周期、成员或 Shared Space 字段。

// GET /api/knowledge-bases?workspace_id=...
// 200: KnowledgeBaseSummary[]

// POST /api/knowledge-bases?workspace_id=...
// 201: KnowledgeBaseDetail

// GET /api/knowledge-bases/:knowledgeBaseId?workspace_id=...
// 200: KnowledgeBaseDetail

// PUT /api/knowledge-bases/:knowledgeBaseId?workspace_id=...
// 200: KnowledgeBaseDetail

// DELETE /api/knowledge-bases/:knowledgeBaseId?workspace_id=...
// 204: empty response

// PUT /api/knowledge-bases/:knowledgeBaseId/pin?workspace_id=...
// 200: KnowledgeBaseDetail
```

### 8.4 现有文件 API

```ts
// GET /api/documents?workspace_id=...
interface KnowledgeCatalog {
  knowledgeBases: Array<{ id: string; name: string }>;
  files: KnowledgeFileSummary[];
}

// POST /api/knowledge-bases/:knowledgeBaseId/documents?workspace_id=...
// multipart/form-data，必须恰好包含一个 file
// 201: KnowledgeFileStatus

// GET /api/knowledge-bases/:knowledgeBaseId/documents/:documentId/status?workspace_id=...
// 200: KnowledgeFileStatus
```

### 8.5 错误响应

```ts
interface ErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    retryable: boolean;
  };
}

// 400: 参数或请求体校验失败
// 401: 认证失败（若由部署层暴露）
// 403: membership、角色或上游权限不足
// 404: Workspace、知识库或文档不存在/不可见
// 409: 资源冲突、删除依赖或重复操作
// 409 ACTIVE_WORKSPACE_DELETE_FORBIDDEN: 目标是活动 Workspace；非重试
// 413: 上传内容超过限制
// 502: WeKnora 返回不可用的上游结果或网关错误
// 504: WeKnora 请求超时
```

## 9. 数据模型

### 9.1 Workspace

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `id` | string | 十进制正整数文本；服务端归属主键 |
| `name` | string | 上游返回；只读摘要字段 |
| `description` | string | 上游返回 |
| `status` | string | 上游状态 |
| `role` | string | membership 角色；未知值按只读处理 |
| `business` | string | 上游返回 |
| `storageQuota` | number | 非负数；展示配额 |
| `storageUsed` | number | 非负数；展示用量 |
| `createdAt` | string | ISO 时间 |
| `updatedAt` | string | ISO 时间 |

### 9.2 KnowledgeBase

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `id` | string | WeKnora 资源 ID；创建后不可变 |
| `name` | string | trim 后 1..120 个字符 |
| `type` | `document \| faq` | 创建时可选；更新时不可变 |
| `description` | string | 可选，由上游约束长度 |
| `tenant_id` | number | MUST 等于请求 Workspace ID |
| `is_temporary` | boolean | 上游可选字段 |
| `is_pinned` | boolean | 当前用户置顶状态 |
| `pinned_at` | string/null | 当前用户置顶时间 |
| `knowledge_count` | number | 非负统计值 |
| `chunk_count` | number | 非负统计值 |
| `processing_count` | number | 非负统计值 |
| `my_permission` | `viewer \| editor` | 上游可选权限；缺失按只读展示 |
| `created_at` | string | ISO 时间 |
| `updated_at` | string | ISO 时间 |
| `chunking_config` | object | 上游配置；不得无审查回显密钥 |
| `embedding_model_id` | string | 上游模型 ID |

### 9.3 管理请求状态

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `workspaceId` | string | 当前请求固定归属；不得从 UI 活动状态推断授权 |
| `knowledgeBaseId` | string/null | 资源操作时必须存在 |
| `operation` | `create \| update \| delete \| pin \| upload \| deleteWorkspace` | 单个请求操作 |
| `status` | `idle \| loading \| saving \| success \| error` | 同一资源不得并发提交相同操作 |
| `error` | string/null | 用户可读，不含内部堆栈 |

## 10. 明确不在本阶段范围内

- **OS-1：** Tenant 创建和其他未由本规格定义的生命周期操作。非活动 Workspace 删除及活动 Workspace 删除禁令由 FR-28 至 FR-33 定义；删除当前活动 Workspace、删除后自动 fallback，以及通过普通应用会话删除唯一 Workspace 均不受支持。
- **OS-2：** Tenant 成员邀请、移除和角色管理。需要单独确认上游接口、审计要求和管理员角色矩阵。
- **OS-3：** Shared Space/Organization 管理、成员管理和知识库共享。Shared Space 与 Tenant 是不同概念，不得在本规格中混用。
- **OS-4：** 知识库复制、跨库搬迁、批量清空、异步任务进度管理。SDK 已有部分能力，但需要单独定义任务生命周期、确认文案和回滚语义。
- **OS-5：** URL 知识、手工 Markdown 知识、标签、Chunk、Artifact 的前端管理。
- **OS-6：** WeKnora 账号登录、浏览器端 token 存储和多用户 BFF 会话模型。本应用当前使用服务端配置账号。
- **OS-7：** 修改 WeKnora wire protocol 的命名；前端可使用 Workspace，SDK 和上游请求仍使用 Tenant 字段与 `X-Tenant-ID`。

## 11. 依赖与批准条件

- 上游 WeKnora 必须确认知识库 CRUD、置顶接口的生产环境权限和错误语义。
- 评审人必须确认 `editor` 是否允许创建、修改和置顶知识库；本草案按 SDK 的可写角色与现有应用约定暂定为允许创建/修改，删除仅 owner。
- 评审人必须确认知识库名称 120 字符上限是否与上游限制一致；若上游更严格，采用更严格限制。
- 规格状态变为 `Approved` 后，实施必须为每个 FR 和 EC 建立可执行测试或浏览器验收记录。
