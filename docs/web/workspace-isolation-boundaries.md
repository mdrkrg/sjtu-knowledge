# Workspace 切换与租户隔离边界

- 状态：Approved
- 日期：2026-07-21
- 适用范围：`apps/web`、`@sjtu-knowledge/weknora-sdk`
- 术语：产品层使用 **Workspace**；WeKnora wire protocol 中对应 **Tenant**，字段和请求头仍使用 `tenant_id`、`X-Tenant-ID`

## 1. 背景与目标

Web 应用允许同一账号访问并切换多个 Workspace。切换后的文档、检索、聊天、会话和卡片必须来自目标 Workspace，且并发请求不能因为其他请求切换 Workspace 而改变租户上下文。

本边界区分两个状态：

1. **活动 Workspace**：浏览器 UI 当前选择的 Workspace，用于发起后续列表和创建请求。
2. **请求 Workspace**：服务端从经过验证的请求参数或持久化资源归属中解析出的 Workspace，是实际授权和访问 WeKnora 数据的依据。

活动 Workspace 不是服务端授权凭据。所有服务端业务请求都必须重新验证请求 Workspace。

## 2. 核心边界

### 2.1 身份与 Workspace 上下文

- 身份认证负责证明调用方账号；Workspace 上下文负责限定该次调用可见的数据。
- 访问 Workspace 数据前，服务端 **MUST** 确认当前身份仍具有目标 Workspace 的 membership。
- 调用 WeKnora Workspace 业务 API 时，客户端 **MUST** 携带与请求 Workspace 一致的 `X-Tenant-ID`。
- 进程级共享客户端 **MUST NOT** 保存可被请求修改的“当前 Workspace”。
- 每个业务请求 **MUST** 通过自有的 `RequestWeKnoraManager`/`WeKnoraSession` 获取 Workspace service，**MUST NOT** 跨请求复用同一可变 session。
- 对某个 Workspace 构造的业务 service，其 `workspaceId` 和 `X-Tenant-ID` **MUST** 在整个请求期间保持不变。

### 2.2 Workspace 切换

`POST /api/workspaces/switch` 是显式的切换验证边界：

1. 校验 `workspace_id` 为正整数。
2. 确认账号具有目标 Workspace membership。
3. 完成 WeKnora Workspace 切换并验证 `auth.me().tenant.id` 等于目标 ID。
4. 返回目标 Workspace 元数据。
5. 只有接口成功后，前端才能更新 `activeWorkspaceId` 并加载目标 Workspace 数据。

切换失败时，前端 **MUST** 保留原活动 Workspace。切换成功不授予额外权限；后续每个服务端请求仍须独立授权。

### 2.3 请求 Workspace 的可信来源

| 操作 | Workspace 来源 | 约束 |
| --- | --- | --- |
| 文档列表、文档详情 | 经严格校验的 `workspace_id` query | membership 校验后使用该 Workspace service |
| 文档图片 | 文档详情生成的 `workspace_id` query | 必须再次校验 membership、文档和知识库归属 |
| 会话列表、创建 | 经严格校验的 `workspace_id` | membership 校验后访问本地 `workspace_id` 数据 |
| 会话详情、改名、删除、分叉 | 服务端持久化会话的 `workspace_id` | 不接受调用方覆盖资源归属 |
| 聊天检索与生成 | 服务端持久化会话的 `workspace_id` | UI 当前 Workspace 或请求 body 不得覆盖 |
| 卡片 | 路由中的 Workspace ID | membership 校验后访问本地 `workspace_id` 数据 |

客户端传入的 Workspace ID 只用于声明目标，不能证明权限。资源已经具有服务端持久化归属时，业务逻辑 **MUST** 使用该归属，不得接受第二个可冲突的 Workspace ID。

## 3. Service 生命周期

应用层通过 `getWorkspaceService(workspaceId)` 获取 Workspace-scoped service：

- 每次获取前 **MUST** 根据当前身份重新检查 membership，使权限撤销及时生效。
- service **MAY** 按 Workspace ID 缓存，但缓存不得绕过 membership 检查。
- 每个缓存项 **MUST** 使用独立、固定的 Workspace 上下文。
- 创建失败的缓存项 **MUST** 被移除，允许后续重试。
- 无 Workspace 上下文的共享 service **MUST NOT** 用于文档、知识库、检索、聊天或其他租户业务数据。

隔离以“每次获取 service 使用独立 session”实现：`getWorkspaceServiceForPrincipal` 每次调用新建 `RequestWeKnoraManager` 与 `WeKnoraSession`，返回的 scoped client 固定其 `workspaceId`/`X-Tenant-ID`，因此不同请求、不同 Workspace service 之间不共享可变认证上下文。

约束：同一个 `RequestWeKnoraManager` 内部只有一个 `WeKnoraSession`，`getWorkspaceService` 与 `createWorkspace` 会调用 `switchWorkspace` 改写其 token。因此同一 manager **MUST NOT** 同时（或先后交错）服务多个 Workspace 的调用；当前所有调用点均满足（每请求/每 service 新建 manager）。未来若共享认证 token 与单飞刷新协调器，scoped client 仍必须不可变。

## 4. 文档与图片边界

文档访问需要两层校验：

1. 目标文档的 `tenant_id` 等于请求 Workspace。
2. 文档所属知识库存在于该 Workspace。

Markdown 中的本地图片地址必须重写为应用图片代理，并携带同一个 `workspace_id`。图片代理必须重新执行 Workspace membership、文档归属和图片 manifest 校验；仅凭 `documentId` 或 `file_path` 不足以授权下载。

不存在、无权限或归属不一致的文档应暴露为 not found，避免泄露跨 Workspace 资源是否存在。

## 5. 会话与聊天边界

聊天 session 创建时绑定一个不可变的 `workspace_id`。后续消息流必须从服务端 session 记录读取该 ID，并用对应 Workspace service 完成：

- 可用知识文件枚举；
- 检索；
- Chat 请求；
- 引用文档过滤。

切换 UI Workspace 不会迁移已有聊天 session。用户切回旧 Workspace 后仍可继续其原 session；在其他 Workspace 下直接访问该 session 必须由服务端归属校验决定，而不是仅依赖前端隐藏。

## 6. 并发与失败语义

- Workspace A 和 B 的请求并发执行时，各自所有 WeKnora 请求头必须始终为 `X-Tenant-ID: A` 和 `X-Tenant-ID: B`。
- 用户切换 Workspace 时，切换前已发出的请求可以完成，但其租户上下文不得随 UI 状态变化。
- membership 在 service 缓存后被撤销时，下一次获取该 Workspace service 必须失败。
- WeKnora 登录、切换或刷新失败不得回退到无 Workspace service，也不得读取其他 Workspace 数据。
- 请求缺少、格式错误或越界的 Workspace ID 必须在访问业务数据前失败。

## 7. API 契约

```ts
type WorkspaceId = string; // 十进制正整数文本

interface SwitchWorkspaceRequest {
  workspace_id: number;
}

interface WorkspaceScopedQuery {
  workspace_id: WorkspaceId;
}

interface WorkspaceService {
  readonly workspaceId: number;
  // client 发出的 Workspace 业务请求固定携带同值 X-Tenant-ID
  readonly client: WeKnoraClient;
}
```

`getWorkspaceService(workspaceId)` 的成功结果表示：调用时 membership 已验证，且返回 service 固定绑定该 Workspace。它不表示未来调用可以跳过 membership 复核。

## 8. 验收标准

### AC-1：成功切换

Given 当前账号属于 Workspace A 和 B，When UI 从 A 切换到 B，Then 服务端验证 B，前端仅在成功后将 B 设为活动 Workspace，并用 B 加载文档、会话和卡片。

### AC-2：切换失败

Given 当前账号不属于 Workspace B，When UI 请求切换到 B，Then 服务端拒绝请求，活动 Workspace 保持不变，且不加载 B 的数据。

### AC-3：并发隔离

Given A、B 两个已授权 Workspace，When 两者的文档或聊天请求并发执行，Then A 的每个 WeKnora 请求仅携带 `X-Tenant-ID: A`，B 的每个请求仅携带 `X-Tenant-ID: B`。

### AC-4：聊天归属

Given 一个属于 A 的聊天 session，When UI 已切换到 B 但该 session 的消息请求仍在执行，Then检索和 Chat 仍固定使用 A，不能改用 B。

### AC-5：图片继承

Given A 中文档返回包含本地图片的 Markdown，When客户端请求重写后的图片 URL，Then URL 携带 A，图片代理重新验证文档属于 A 后才下载。

### AC-6：权限撤销

Given A 的 service 已缓存，When账号的 A membership 被撤销，Then下一次业务请求在使用缓存 service 前失败。

## 9. 非目标

- 本文档不规定活动 Workspace 跨浏览器刷新、标签页或设备的持久化方式。
- 本文档不要求不同 Workspace 共享 token；共享认证是性能优化，不能削弱隔离边界。
- 本文档不改变 WeKnora wire protocol 中的 Tenant 命名。
- 本文档不定义 SQLite 迁移兼容策略；迁移历史重置是独立的发布阻塞问题。
