# 浏览器身份与用户级会话管理修复规格

**Status:** Approved
**Date:** 2026-07-24
**Author:** Oh My Pi
**Reviewers:** 项目维护者
- 适用范围：`apps/web`、`@sjtu-knowledge/weknora-sdk`
- 关联规格：[`workspace-isolation-boundaries.md`](../workspace-isolation-boundaries.md)、[`auth-spec.md`](../../../packages/weknora-sdk/docs/auth-spec.md)

## Context — 背景

当前 Web 应用使用进程级 WeKnora 服务账号处理所有浏览器请求。本地 `chat_sessions` 仅绑定 `workspace_id`，没有浏览器用户身份，也没有 `user_id` 所有权边界。因此，同一部署的不同浏览器用户会共享服务账号权限和本地聊天会话。

目标身份模型为：Workspace 可由其成员共享；聊天会话属于创建者本人。任何仍具有 Workspace membership 的用户都可以在该 Workspace 创建自己的会话，不受 Workspace 角色限制；用户不能列出、读取、修改、删除、分叉或发送消息到其他用户的会话。

浏览器身份采用应用 BFF 会话。浏览器向应用登录接口提交 WeKnora 凭据；应用代理 WeKnora 登录，将上游 token 加密保存在服务端，并向浏览器设置 HttpOnly 不透明会话 Cookie。业务请求中的可信 `user_id` 必须来自该服务端会话经 WeKnora 验证后的身份，不能来自 query、path、body、普通请求头或浏览器存储。

本规格同时修复审计发现的认证恢复、消息幂等、单会话并发、前端请求生命周期、默认会话竞态、错误契约、消息顺序和全量加载问题。

## 2. 已确认决策

1. 浏览器身份使用 **HttpOnly 应用会话**。
2. 应用登录代理 WeKnora 邮箱密码登录；不建立独立账号系统。
3. Workspace membership 和业务请求均使用当前浏览器用户的 WeKnora 身份，不再使用进程级服务账号代替用户。
4. 本地会话 scope 是不可变的 `(workspace_id, user_id)`。
5. 任意具有目标 Workspace membership 的用户，包括 viewer，均可创建和使用自己的聊天会话。
6. 同一会话只允许一个活跃生成回合；不同幂等键的并发请求返回 `409`，不排队、不自动分支。
7. 应用会话采用 7 天滚动空闲期限和 30 天绝对期限。
8. 旧聊天会话归属迁移执行时配置的 WeKnora 服务账号。

## 3. 术语与信任边界

- **应用会话**：应用服务端保存的浏览器登录状态，不等同于聊天会话或 SDK `WeKnoraSession`。
- **聊天会话**：`chat_sessions` 中的一条知识问答会话。
- **主体（Principal）**：从有效应用会话中解析出的不可伪造身份，至少包含 `user_id`。
- **请求 Workspace**：由严格校验的请求参数或持久化资源归属确定的 Workspace。
- **回合（Turn）**：一次用户消息及其对应的一次 assistant 生成。
- **活跃回合**：状态为 `pending` 或 `streaming` 的回合。

浏览器提供的 `user_id` 没有授权意义。即使请求字段与当前主体相同，服务端也必须忽略或拒绝该字段，并从应用会话派生 `user_id`。

## Functional Requirements — 功能需求

### 4.1 应用身份

- FR-1: 应用 MUST 提供同源 `POST /api/auth/login`，代理 WeKnora 邮箱密码登录。
- FR-2: 登录成功后，应用 MUST 调用 `auth.me()`，以 `auth.me().user.id` 作为主体 `user_id`；不得信任登录请求或未验证 token 中的独立用户字段。
- FR-3: 浏览器 MUST 只收到高熵不透明会话 Cookie；WeKnora access token、refresh token、密码和 `user_id` 授权声明 MUST NOT 写入 `localStorage`、`sessionStorage` 或可由 JavaScript 读取的 Cookie。
- FR-4: 应用 MUST 只保存会话 token 的 SHA-256 摘要，并使用 AES-256-GCM 加密保存 WeKnora access token 和 refresh token；密码 MUST NOT 持久化或记录。
- FR-5: 所有受保护 API MUST 先解析应用会话。缺少、过期、被撤销或无法解密的会话 MUST 返回 `401 AUTH_REQUIRED`，且不得访问本地业务数据或 WeKnora 业务 API。
- FR-6: 应用会话 MUST 具有 7 天滚动空闲期限和自创建起 30 天绝对期限。滚动续期不得越过绝对期限。
- FR-7: `POST /api/auth/logout` MUST 撤销当前应用会话、删除服务端 token 数据并清除 Cookie。它 MUST NOT 默认调用 WeKnora `/auth/logout`，因为该上游操作会撤销该用户的全部设备会话。
- FR-8: 所有非安全方法（POST、PUT、PATCH、DELETE）MUST 校验 `Origin` 与应用公开 Origin 完全一致，并使用生产 `SameSite=None` 会话 Cookie（见 FR-9）；不匹配或缺失 Origin MUST 返回 `403 CSRF_REJECTED`。
- FR-9: 生产 Cookie MUST 使用 `__Host-sjtu_session`、`Secure`、`HttpOnly`、`SameSite=None`、`Partitioned`、`Path=/`，且不得设置 `Domain`。本地 HTTP 开发 MAY 使用 `sjtu_session`，但仍 MUST 使用 `HttpOnly`、`SameSite=Lax`、`Path=/`。
- FR-10: 身份验证成功后，每个 Workspace 业务请求 MUST 使用该主体自己的 WeKnora token，并重新确认目标 Workspace membership。
- FR-11: WeKnora token 刷新 MUST 对每个应用会话 single-flight；刷新 token 轮换结果 MUST 原子持久化。刷新失败 MUST 撤销本地应用会话并返回 `401 AUTH_EXPIRED`。
- FR-12: SDK MUST 允许受保护的 `/auth/me` 在 401 时进入一次自动刷新和一次 replay；登录、刷新、登出等认证控制端点仍 MUST 排除在自动刷新之外。
- FR-13: 登录、认证和日志上下文 MAY 记录 `user_id`、应用会话记录 ID 和错误码，但 MUST NOT 记录 Cookie、密码、access token、refresh token、加密 token 或其完整摘要。

### 4.2 Workspace 与聊天会话所有权

- FR-14: `chat_sessions` MUST 持久化非空、不可变的 `user_id`，会话资源 scope MUST 是 `(workspace_id, user_id)`。
- FR-15: 任何具有目标 Workspace membership 的主体 MUST 能创建自己的聊天会话；创建权限 MUST NOT 因 `viewer` 等 Workspace 角色而被拒绝。
- FR-16: 会话列表 MUST 同时按当前主体 `user_id` 和请求 `workspace_id` 过滤。
- FR-17: 会话详情、改名、删除、分叉、消息读取和消息发送 MUST 从持久化会话读取 `workspace_id` 与 `user_id`，并要求二者分别匹配已授权请求 Workspace 和当前主体。
- FR-18: 对属于其他用户、其他 Workspace、不存在或当前主体已失去 Workspace membership 的会话，服务端 MUST 返回相同的 `404 SESSION_NOT_FOUND`，不得泄露资源是否存在或其所有者。
- FR-19: 请求 API MUST NOT 接受可覆盖会话所有者的 `user_id`，也 MUST NOT 接受可覆盖既有会话归属的 `workspace_id`。
- FR-20: 分叉 MUST 仅允许分叉当前主体自己的会话；新会话 MUST 继承源会话的 `workspace_id`，并将 `user_id` 设置为当前主体。
- FR-21: 会话处于活跃回合时，改名、删除和分叉 MUST 返回 `409 SESSION_BUSY`；服务端不得只依赖 UI 禁用状态。
- FR-22: 删除当前活动会话后，前端 MUST 选择删除项之后的相邻会话；没有后项时选择前一项；没有剩余项时进入空状态并调用幂等 bootstrap 创建默认会话。

### 4.3 默认会话与列表加载

- FR-23: 应用 MUST 提供按 `(workspace_id, user_id)` 幂等的默认会话 bootstrap 操作。并发首次加载 MUST 返回同一会话，不得创建多个“新对话”。
- FR-24: 会话列表 MUST 使用游标分页，只返回 summary，不得在初始化时并发获取所有会话完整历史。
- FR-25: 会话详情和消息 MUST 按需加载；单个详情加载失败不得清空或阻断其他会话 summary。
- FR-26: 会话列表排序 MUST 为 `(updated_at DESC, id DESC)`，游标 MUST 同时包含这两个排序键。
- FR-27: 消息 MUST 具有每会话严格递增的 `sequence`，并按 `sequence ASC` 分页和渲染。时间戳不得作为唯一顺序依据。
- FR-28: 消息 limit MUST 下推 SQLite 查询，不得先读取全部消息再在 JavaScript 中截断。

### 4.4 消息幂等与生成状态

- FR-29: 每次发送消息 MUST 携带 UUID 格式的 `Idempotency-Key` 请求头；缺失或无效时返回 `400 INVALID_IDEMPOTENCY_KEY`。
- FR-30: 服务端 MUST 在同一数据库事务中创建回合、持久化 user message，并为 `(session_id, idempotency_key)` 建立唯一约束。
- FR-31: 同一会话已有活跃回合时，不同幂等键的请求 MUST 返回 `409 SESSION_BUSY`，且不得写入第二条 user message。
- FR-32: 相同幂等键重试 MUST NOT 再次调用检索或生成：已完成回合 MUST 以 SSE 重放持久化的 `start` 和 `complete`；活跃、失败或取消回合 MUST 返回包含既有回合状态的错误 envelope。
- FR-33: 回合状态 MUST 持久化为 `pending | streaming | completed | failed | cancelled`，并记录 `created_at`、`updated_at`、`heartbeat_at`、关联 user message、可选 assistant message及稳定错误码。
- FR-34: 在调用任何上游检索或生成前，回合和 user message MUST 已持久化。任一后续失败或断连 MUST 将回合更新为 `failed` 或 `cancelled`，不得留下无法识别的活跃半回合。
- FR-35: 服务端 MUST 在开始新回合前回收 `heartbeat_at` 超过 2 分钟的活跃回合，将其标记为 `failed`、错误码 `TURN_STALE`。流式生成期间 MUST 至少每 30 秒更新一次 heartbeat。
- FR-36: `start`、`complete` 和 `error` SSE 事件 MUST 包含 `turn_id`。终端 `error` 事件 MUST 使用统一的 `{ code, message, retryable, turn_id }` 形状。
- FR-37: 聊天消息 MUST 在服务端执行 Unicode trim，trim 后长度 MUST 为 1–20,000 个 Unicode code point。纯空白或超限输入 MUST 在写数据库前返回 `400 INVALID_MESSAGE`。

### 4.5 前端生命周期与竞态

- FR-38: 每个运行中的聊天流 MUST 绑定 `AbortController`。Workspace 切换和 controller dispose MUST abort 相关流，并使服务端将对应回合标记为 `cancelled`。
- FR-39: 流回调写状态前 MUST 确认 controller 未 dispose、Workspace generation 仍匹配且目标会话仍存在。
- FR-40: `selectSession` MUST 使用独立、单调递增的 selection generation 或取消前一请求，保证最后一次用户选择获胜。
- FR-41: 前端 MUST 使用服务端持久化的回合状态恢复刷新后的 UI，不得将进程内 `responseStatus` 作为并发或恢复的权威状态。
- FR-42: 前端 MUST 解析统一错误 envelope 的 `error.message`，不得读取不存在的 `detail` 并丢失服务端错误。

### 4.6 迁移与切换

- FR-43: 数据迁移 MUST 在事务中将所有旧 `chat_sessions` 回填给迁移时 `WEKNORA_EMAIL/WEKNORA_PASSWORD` 对应的 `auth.me().user.id`，随后将 `user_id` 设为 NOT NULL。
- FR-44: 旧会话 owner 解析失败、WeKnora 不可达、旧会话存在但服务账号缺少稳定 `user_id` 时，迁移 MUST 失败并保持原数据库可恢复状态；不得写空 owner、猜测 ID 或部分迁移。
- FR-45: 迁移 MUST 为旧消息按 `(created_at ASC, id ASC)` 回填 `sequence`，并为每个会话建立唯一 `(session_id, sequence)` 约束。
- FR-46: 迁移 MUST 为每个 `(workspace_id, legacy_owner_user_id)` 将最近更新的现有会话登记为 bootstrap 会话；没有旧会话时不创建数据。
- FR-47: 切换后，进程级服务账号 MUST NOT 用于浏览器 Workspace 目录、文档、会话、检索或聊天请求。`WEKNORA_EMAIL/WEKNORA_PASSWORD` 只用于显式旧数据迁移，完成后运行时不再要求这两个变量。
- FR-48: 新 schema 和身份 API 部署 MUST 是一次干净切换；不得保留无认证 API、客户端传入 `user_id`、旧全局 manager fallback 或跨用户兼容读取路径。

## Non-Functional Requirements — 非功能需求

- **NFR-1 安全**：会话 Cookie MUST 至少包含 256 bit CSPRNG 熵；数据库泄露不得直接提供可用 Cookie token 或明文 WeKnora token。
- **NFR-2 安全**：认证、所有权和 membership 检查 MUST 在读取或变更业务数据之前完成。
- **NFR-3 隔离**：跨用户和跨 Workspace 的自动化测试 MUST 覆盖所有聊天会话端点；任何返回其他用户会话 ID、标题、消息、数量或存在性的行为均不合格。
- **NFR-4 一致性**：同一会话并发发送 20 个不同幂等键时，数据库 MUST 最多产生一个活跃回合和一条被接受的 user message；其余请求均为 `409`。
- **NFR-5 幂等**：同一幂等键并发发送 20 次时，上游检索和生成 MUST 最多执行一次。
- **NFR-6 性能**：会话列表默认页大小 30、最大 100；消息默认页大小 50、最大 200。首次 Workspace 加载 MUST 发起至多一个会话列表请求和一个 bootstrap 请求，不得按会话数量产生 N 个详情请求。
- **NFR-7 数据库**：所有 scope、排序和幂等查询 MUST 有匹配索引，并通过查询计划确认不对完整会话/消息表执行无约束扫描。
- **NFR-8 可靠性**：token refresh、回合开始、状态终止、bootstrap 和迁移 MUST 使用数据库事务或可证明等价的原子操作。
- **NFR-9 可观测性**：登录、登出、认证失败、refresh、会话越权隐藏、回合冲突和终端状态 MUST 产生日志事件及稳定错误码；日志必须满足 FR-13。
- **NFR-10 兼容性**：生产迁移完成前应用 MUST 不启动新版本路由；迁移失败 MUST 以非零状态终止启动流程。

## API Contracts — API 契约

### 6.1 公共 envelope

```ts
interface ApiSuccess<T> {
  success: true;
  data: T;
}

interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}
```

所有本规格涉及的 JSON 成功响应 MUST 使用 `ApiSuccess<T>`，错误响应 MUST 使用 `ApiError`。`204` 和已建立的 SSE 流除外。

### 6.2 身份 API

```ts
interface LoginRequest {
  email: string;
  password: string;
}

interface AuthenticatedUser {
  id: string;
  username: string;
  email: string;
  avatar: string;
}

interface AuthSessionResponse {
  user: AuthenticatedUser;
  workspaces: WorkspaceRecord[];
  expires_at: string;          // 当前滚动空闲期限
  absolute_expires_at: string; // 30 天绝对期限
  session_id: string;          // 非凭据：页面绑定标识，仅用于回显
}
```

`session_id` 不是凭据，Cookie 仍是唯一认证载体。拿到响应的 document MUST 在后续 API（含 SSE）请求中回显 `App-Session-Id`；服务端先解析 Cookie，再比较两者，不一致 MUST 返回 `403 AUTH_SESSION_REPLACED`，且不重新签发或清除 Cookie。该比较是已绑定页面的语境一致性约束，不替代 membership 校验：省略该 header 的请求（直链资源、非浏览器客户端）照常通过。

| 方法与路径 | 成功 | 主要错误 |
| --- | --- | --- |
| `POST /api/auth/login` | `200 ApiSuccess<AuthSessionResponse>` + Set-Cookie | `400 INVALID_REQUEST`、`401 INVALID_CREDENTIALS`、`502 AUTH_PROVIDER_ERROR` |
| `GET /api/auth/session` | `200 ApiSuccess<AuthSessionResponse>` | `401 AUTH_REQUIRED`、`401 AUTH_EXPIRED`、`403 AUTH_SESSION_REPLACED` |
| `POST /api/auth/logout` | `204` + 清除 Cookie | `403 CSRF_REJECTED`；无有效会话时仍幂等返回 `204` |

### 6.3 会话列表、详情和 bootstrap

```ts
type WorkflowId = "blank" | "quiz" | "cheatsheet" | "crash-course";

type TurnStatus = "pending" | "streaming" | "completed" | "failed" | "cancelled";

interface SessionSummary {
  id: string;
  workspace_id: string;
  title: string;
  workflow_id: WorkflowId;
  created_at: string;
  updated_at: string;
  message_count: number;
  active_turn: { id: string; status: "pending" | "streaming" } | null;
}

interface ChatMessage {
  id: string;
  sequence: number;
  role: "user" | "assistant";
  parts: AnswerPart[];
  references: SourceReference[];
  created_at: string;
  turn_id: string | null;
  turn_status: TurnStatus | null;
}

interface CursorPage<T> {
  items: T[];
  next_cursor: string | null;
}

interface SessionDetail extends SessionSummary {
  messages: CursorPage<ChatMessage>;
}

interface CreateSessionRequest {
  workspace_id: string;
  title?: string;
  workflow_id?: WorkflowId;
}
```

`user_id` MUST NOT 出现在创建或变更请求中。响应 MAY 返回当前用户自己的 `user_id` 用于展示，但不得依赖该字段授权；本规格默认不返回以缩小数据表面。

| 方法与路径 | 语义 |
| --- | --- |
| `GET /api/sessions?workspace_id=&limit=&cursor=` | 当前主体在该 Workspace 的 summary 页 |
| `POST /api/sessions` | 为当前主体创建会话，返回 `201 ApiSuccess<SessionDetail>` |
| `PUT /api/sessions/bootstrap` | 原子获取或创建当前主体在 Workspace 的默认会话，返回 `200 ApiSuccess<{ session: SessionDetail; created: boolean }>` |
| `GET /api/sessions/:id?message_limit=&before_sequence=` | 当前主体的详情和一页消息 |
| `PATCH /api/sessions/:id` | 当前主体改名 |
| `DELETE /api/sessions/:id` | 当前主体删除；成功 `204` |
| `POST /api/sessions/:id/fork` | 分叉当前主体会话，返回 `201` |

列表 cursor 是服务端生成的不透明 base64url 值，逻辑内容为 `{ updated_at, id }`。无效 cursor 返回 `400 INVALID_CURSOR`。消息 `before_sequence` 为正整数；响应返回小于该值的最近一页，并以升序呈现。

### 6.4 回合和 SSE

```ts
interface ChatRequest {
  message: string;
}

interface ChatTurn {
  id: string;
  session_id: string;
  idempotency_key: string;
  status: TurnStatus;
  user_message_id: string;
  assistant_message_id: string | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
}

type ChatStreamEvent =
  | { name: "start"; data: { turn_id: string; message_id: string } }
  | { name: "title"; data: { turn_id: string; title: string } }
  | { name: "delta"; data: { turn_id: string; text: string } }
  | { name: "complete"; data: ChatResponse & { turn_id: string } }
  | {
      name: "error";
      data: { turn_id: string; code: string; message: string; retryable: boolean };
    };
```

| 方法与路径 | 语义 |
| --- | --- |
| `POST /api/sessions/:id/messages` | 要求 `Idempotency-Key`；新回合成功时建立 SSE |
| `GET /api/sessions/:id/turns/:turnId` | 返回当前主体的持久化回合状态 |

在响应头发送前发现的错误使用 JSON `ApiError`。SSE 建立后的错误只使用终端 `error` event，随后关闭流。相同 key 的 completed replay 不发送历史 delta，只发送 `start` 和 `complete`。

### 6.5 状态码和稳定错误码

| HTTP | 错误码 | 含义 |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | JSON 或字段无效 |
| 400 | `INVALID_MESSAGE` | trim 后为空或超过 20,000 code point |
| 400 | `INVALID_IDEMPOTENCY_KEY` | key 缺失或不是 UUID |
| 401 | `AUTH_REQUIRED` | 无有效应用会话 |
| 401 | `AUTH_EXPIRED` | 应用会话或上游 refresh 已失效 |
| 403 | `CSRF_REJECTED` | unsafe 请求 Origin 不可信 |
| 403 | `AUTH_SESSION_REPLACED` | 页面绑定与 Cookie 解析出的会话不一致（新 launch 替换后旧页） |
| 404 | `WORKSPACE_NOT_FOUND` | 当前主体无 membership 或 Workspace 不存在 |
| 404 | `SESSION_NOT_FOUND` | 会话不存在或不属于当前 `(workspace_id, user_id)` scope |
| 409 | `SESSION_BUSY` | 不同 key 与活跃回合冲突，或活跃时执行会话变更 |
| 409 | `TURN_IN_PROGRESS` | 相同 key 对应回合仍活跃 |
| 409 | `TURN_FAILED` | 相同 key 对应回合已失败或取消 |
| 502 | `AUTH_PROVIDER_ERROR` | WeKnora 登录/身份服务异常 |
| 502/504 | `PROVIDER_ERROR` | 检索、生成或超时错误 |

## Data Models — 数据模型

### 7.1 `app_auth_sessions`

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `id` | text | UUID PK，仅服务端日志关联，不写 Cookie；作为非凭据 `session_id` 回显给页面绑定 |
| `token_hash` | text | SHA-256 hex，NOT NULL UNIQUE |
| `user_id` | text | NOT NULL，来自 `auth.me()` |
| `access_token_ciphertext` | text | NOT NULL，AES-GCM 密文 + nonce + tag 版本化封装 |
| `refresh_token_ciphertext` | text | NOT NULL，同上 |
| `auth_method` | text | NOT NULL，默认 `password`；`CHECK (auth_method IN ('password','oauth','lti'))`，记录会话建立来源，仅用于展示与条件渲染 |
| `token_version` | integer | NOT NULL，默认 1；轮换 CAS |
| `created_at` | text | NOT NULL ISO-8601 UTC |
| `last_seen_at` | text | NOT NULL |
| `idle_expires_at` | text | NOT NULL，最多 now + 7 天 |
| `absolute_expires_at` | text | NOT NULL，created_at + 30 天 |
| `refresh_lease_until` | text nullable | 跨请求 refresh 协调 |
| `revoked_at` | text nullable | 注销或 refresh 失败时间 |

索引：`ux_app_auth_sessions_token_hash`、`ix_app_auth_sessions_user_expiry(user_id, idle_expires_at)`。

### 7.2 `chat_sessions` 变更

新增：

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `user_id` | text | NOT NULL、创建后不可更新 |

替换索引为：

- `ix_chat_sessions_owner_workspace_updated(user_id, workspace_id, updated_at DESC, id DESC)`；
- 任何按 `id` 查询仍必须追加 `user_id` 条件，不能先无 scope 读取详情再返回。

### 7.3 `chat_messages` 变更

新增：

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `sequence` | integer | NOT NULL，正整数 |
| `turn_id` | text nullable | FK → `chat_turns.id`；fork/旧历史可为空 |

约束与索引：

- UNIQUE `(session_id, sequence)`；
- `ix_chat_messages_session_sequence(session_id, sequence)`；
- 消息 ID 继续使用 UUID PK。

### 7.4 `chat_turns`

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `id` | text | UUID PK |
| `session_id` | text | NOT NULL FK，删除会话时 cascade |
| `idempotency_key` | text | NOT NULL UUID |
| `status` | text | NOT NULL，限定 TurnStatus |
| `user_message_id` | text | NOT NULL UNIQUE FK |
| `assistant_message_id` | text nullable | UNIQUE FK |
| `error_code` | text nullable | 稳定错误码，不存敏感 provider body |
| `created_at` | text | NOT NULL |
| `updated_at` | text | NOT NULL |
| `heartbeat_at` | text | NOT NULL |

约束与索引：

- UNIQUE `(session_id, idempotency_key)`；
- partial UNIQUE `(session_id)` WHERE status IN (`pending`, `streaming`)；
- `ix_chat_turns_session_updated(session_id, updated_at DESC)`。

### 7.5 `chat_session_bootstraps`

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `workspace_id` | integer | 复合 PK，第一列 |
| `user_id` | text | 复合 PK，第二列 |
| `session_id` | text | NOT NULL UNIQUE FK，删除会话时 cascade |

bootstrap 在单个事务中：读取映射；映射缺失时选择该 scope 最近会话；仍无会话时创建；最后插入映射。唯一约束处理并发 loser，loser 必须重新读取 winner，不得再创建。

## 8. 迁移与发布方案

1. **预检**：备份 SQLite；确认 `WEKNORA_BASE_URL`、`WEKNORA_EMAIL`、`WEKNORA_PASSWORD` 可登录且 `auth.me().user.id` 非空；记录该 ID 的不可逆迁移确认日志，但不记录凭据/token。
2. **原子 schema 迁移**：创建新表；为旧会话写入 legacy owner；按 `(created_at, id)` 回填 sequence；复制数据并校验每表行数、FK 和唯一约束；切换表名；创建索引和 bootstrap 映射。
3. **认证配置**：新增 `APP_SESSION_ENCRYPTION_KEY`（32-byte base64）、`APP_PUBLIC_ORIGIN`；生产缺失时启动失败。迁移完成后运行时移除对 `WEKNORA_EMAIL/WEKNORA_PASSWORD` 的要求。
4. **干净切换**：部署身份 API、登录 UI、所有 request-scoped WeKnora service、用户级 SessionService、分页和回合 API；不提供旧未认证路径。
5. **启动门禁**：应用启动时检查 schema version、`user_id NOT NULL`、消息 sequence 唯一索引和 encryption key；任一不满足则退出。
6. **迁移验证**：比较会话数、消息数、每会话 message_count；确认所有旧会话 owner 等于预检 user ID；运行 `PRAGMA foreign_key_check` 和重复 scope/sequence 检查。
7. **回滚**：在新版本接受真实多用户写入前，可恢复备份并回滚应用。接受新写入后不得用旧 schema 启动；回滚必须保留新库并执行显式反向数据迁移，避免丢失用户归属和回合状态。

迁移命令 MUST 是显式、可重复失败且有迁移 ledger 的命令；不得在普通请求中懒迁移。它 MAY 自动调用 WeKnora 解析 legacy owner，但数据库写入必须在解析成功之后开始。

## Acceptance Criteria — 验收标准

### AC-1: 登录建立可信主体 (FR-1、FR-2、FR-3、FR-4、FR-5、FR-13、NFR-1、NFR-9)

Given: 有效 WeKnora 凭据。When: 浏览器登录。Then: 应用通过 `auth.me()` 得到 user ID、保存加密 token、只设置 HttpOnly 不透明 Cookie，并且响应和浏览器存储中没有 WeKnora token 或密码。

### AC-2: 伪造 user_id 无效 (FR-2、FR-19、NFR-2)

Given: Alice 的有效应用会话。When: 请求 query/body/header 声称 `user_id=Bob`。Then: 服务端仍只以 Alice 为主体，且不得返回或写入 Bob 的会话。

### AC-3: 应用会话期限 (FR-5–FR-7)

Given: 一个应用会话。When: 7 天内持续访问。Then: 空闲期限滚动但不超过创建后 30 天；When: 空闲或绝对期限到期。Then: 请求返回 `401`、服务端 token 不再可用且 Cookie 被清除。

### AC-4: CSRF (FR-8–FR-9)

Given: 有效 Cookie。When: unsafe 请求缺少 Origin 或 Origin 不等于 `APP_PUBLIC_ORIGIN`。Then: 返回 `403 CSRF_REJECTED` 且没有业务写入；When: 同源请求到达。Then: 继续正常认证和授权。

### AC-5: 用户 token 恢复 (FR-10、FR-11、FR-12、NFR-8)

Given: access token 已过期且 refresh token 有效。When: `auth.me()` 或 Workspace 业务请求返回首个 401。Then: 同一应用会话只刷新一次、原子保存轮换 token、replay 一次并成功，不得要求重启进程。

### AC-6: 同 Workspace 用户隔离 (FR-14、FR-16、FR-17、FR-18、NFR-2、NFR-3)

Given: Alice 和 Bob 都是 Workspace A 成员且各有会话。When: 两人列表或读取详情。Then: 各自只看到自己的会话；When: Alice 直接使用 Bob 的 session ID 执行 GET/PATCH/DELETE/fork/messages。Then: 所有操作均返回相同 `404 SESSION_NOT_FOUND` 且 Bob 数据不变。

### AC-7: 任意成员可创建个人会话 (FR-15)

Given: owner、editor 和 viewer 都具有 Workspace A membership。When: 各自创建会话。Then: 三者均成功，且每个新会话分别绑定其主体 user ID。

### AC-8: membership 撤销 (FR-10、FR-18)

Given: Alice 的会话仍存在但 Alice 的 Workspace membership 被撤销。When: Alice 列表、读取或发送消息。Then: 返回 `404`，且本地数据和上游业务 API 均不被访问。

### AC-9: 分叉归属 (FR-20–FR-21)

Given: Alice 的已完成会话。When: Alice 分叉。Then: 新会话属于 Alice 和原 Workspace、消息顺序保持稳定；When: Bob 分叉该 ID 或源会话仍有活跃回合。Then: 分别返回 `404` 或 `409`。

### AC-10: 默认会话并发 (FR-22–FR-23)

Given: Alice 在 Workspace A 没有会话。When: 20 个并发 bootstrap 请求到达。Then: 只创建一条会话且所有成功响应返回同一 ID；When: 该会话被删除且无剩余项。Then: 下一次 bootstrap 创建且只创建一个新默认会话。

### AC-11: 按需分页 (FR-24、FR-25、FR-26、FR-27、FR-28、NFR-6、NFR-7)

Given: 150 个会话且每个有 500 条消息。When: Workspace 首次加载。Then: 只获取第一页 summary，不发起 150 个 detail 请求；When: 选中一个会话。Then: 只读取配置页大小的消息，SQL 使用 limit 和匹配索引，分页无重复或遗漏。

### AC-12: 不同 key 并发 (FR-29–FR-31、NFR-4)

Given: 无活跃回合。When: 同一会话并发提交 20 个不同 key。Then: 最多一个请求建立 SSE 和持久化 user message，其余返回 `409 SESSION_BUSY`，上游生成最多执行一次。

### AC-13: 相同 key 幂等 (FR-30–FR-32、NFR-5)

Given: 同一请求 key。When: 并发或网络重试 20 次。Then: 数据库仅有一个回合和一条 user message、上游最多执行一次；完成后再次请求只重放持久化 `start`/`complete`。

### AC-14: 失败与中断可恢复 (FR-33、FR-34、FR-35、FR-36、FR-41、NFR-8、NFR-9)

Given: user message 已提交。When: 检索失败、生成失败、客户端断连或进程遗留 stale 回合。Then: 回合分别进入稳定 `failed`/`cancelled` 状态；刷新详情可观察该状态，且后续新 key 可开始新回合。

### AC-15: 服务端消息校验 (FR-37)

Given: 纯空白、20,001 code point 或合法 20,000 code point 输入。When: 直接调用 API。Then: 前两者在数据库写入前返回 `400 INVALID_MESSAGE`，合法边界值可进入回合。

### AC-16: 前端流生命周期 (FR-38–FR-39)

Given: 正在生成。When: 切换 Workspace 或 dispose controller。Then: 浏览器 abort 流、服务端回合变为 cancelled、旧回调不再修改状态或继续消耗上游生成。

### AC-17: 最后选择获胜 (FR-40)

Given: 先选择慢响应 A 再选择快响应 B。When: B 先完成且 A 后完成。Then: 最终 activeSessionId 保持 B，A 不能覆盖最后意图。

### AC-18: 删除 fallback (FR-21–FR-22)

Given: 列表 A、B、C 且 B 活动。When: 删除 B。Then: C 激活；When: 删除 C。Then: A 激活；When: 删除唯一会话。Then: UI 进入空状态并通过 bootstrap 得到唯一新会话；活跃回合会话不能删除或改名。

### AC-19: 错误契约 (FR-36、FR-42)

Given: 服务端返回验证、认证、冲突或 provider 错误。When: 前端处理 JSON 或 SSE。Then: 展示 `error.message` 或 event `message`，保留稳定 code，不退化为 HTTP statusText。

### AC-20: 旧数据迁移 (FR-43、FR-44、FR-45、FR-46、FR-47、FR-48、NFR-10)

Given: 含旧会话和同毫秒消息的数据库。When: 迁移服务账号可验证。Then: 所有会话归属该账号、消息按 `(created_at,id)` 获得唯一 sequence、行数和 FK 保持一致；When: 身份解析失败。Then: 数据库保持迁移前状态且新应用拒绝启动。

## Edge Cases — 边界情况

- EC-1: 登录成功但 `auth.me()` 无 user、user ID 为空或形状无效：删除临时 token，返回 `502 AUTH_PROVIDER_ERROR`，不建立应用会话。
- EC-2: refresh token 被轮换、撤销或过期：仅一次 refresh 尝试，撤销本地会话，返回 `401 AUTH_EXPIRED`。
- EC-3: 两个进程同时刷新同一应用会话：通过 refresh lease 与 token_version CAS 只允许一个持有者提交；loser 重新读取新版本，不使用旧 refresh token重试。
- EC-4: 用户仍有 Cookie 但数据库会话被删除：按未登录处理并清 Cookie。
- EC-5: 用户被移出 Workspace：隐藏本地会话，但不删除数据；恢复 membership 后可再次看到自己的历史。
- EC-6: 同一个 session ID 属于其他用户或其他 Workspace：始终统一为 `404 SESSION_NOT_FOUND`。
- EC-7: bootstrap winner 在并发 loser 读取前被删除：loser重新进入一次完整事务；最多重试一次，仍冲突则返回可重试 `409`。
- EC-8: 客户端在 `start` 前断开：若 user message 已提交，回合标记 cancelled；前端恢复草稿的策略不得重复自动发送。
- EC-9: 客户端在 `complete` 持久化后但收到事件前断开：相同 key 重试得到 completed replay，不再次生成。
- EC-10: title 自动生成与用户改名竞态：用户改名将关闭 auto-title pending；后到的自动标题不得覆盖用户标题。
- EC-11: 分叉包含旧的失败回合：只复制已持久化消息，不复制回合锁、idempotency key 或活跃状态；复制消息的 `turn_id` 为空并重新编号。
- EC-12: cursor 指向已删除项或列表期间有新增会话：使用稳定 tuple seek pagination；允许新增项出现在后续刷新，不允许同一次向后分页重复已返回 ID。
- EC-13: SQLite busy：回合开始和 bootstrap 使用短事务及有界 busy timeout；超时返回可重试错误，不在事务内执行网络调用。
- EC-14: encryption key 错误或轮换未完成：启动失败，不把解密失败降级为匿名或服务账号请求。
- EC-15: 迁移中发现 FK 破损、重复 ID 或无法生成唯一 sequence：整个数据库事务回滚并输出非敏感诊断。

## 11. 测试与验证矩阵

实现必须至少包含：

1. `app_auth_sessions` service 单元测试：hash、加解密、期限、撤销、refresh single-flight/CAS。
2. auth route 集成测试：login/session/logout、Cookie flags、Origin、上游错误。
3. 每个会话 API 的 Alice/Bob/撤销 membership 三主体访问矩阵。
4. SessionService 数据库测试：所有查询都要求 `user_id`、bootstrap 并发、分页、sequence、fork 和 busy guard。
5. ChatService 测试：不同 key 冲突、相同 key 幂等、completed replay、失败/cancel/stale 状态。
6. SDK auth 测试：`auth.me()` 401 → single-flight refresh → replay 一次；refresh 失败清理。
7. controller 测试：stream abort、disposed guard、selection last-intent-wins、删除 fallback、统一错误解析。
8. 迁移夹具测试：旧库成功迁移、身份解析失败回滚、同毫秒顺序、行数/FK/索引校验。
9. 浏览器 smoke test：Alice/Bob 登录同一 Workspace，各自创建并聊天，双方列表互不可见；切换 Workspace 取消流；刷新后恢复 failed/completed 状态。
10. 完整验证：`just fix`、相关 Vitest、`pnpm --filter @sjtu-knowledge/web run typecheck`、`just verify`、生产构建后真实浏览器流程。

## Out of Scope — 非目标

- OS-1: 不建立独立于 WeKnora 的用户、密码、注册、找回密码或 MFA 系统。
- OS-2: 不在本规格实现 OIDC 登录；未来 OIDC 必须建立相同 HttpOnly 应用会话，不得把 token 放入 URL 后长期保存在浏览器。
- OS-3: 不允许读取或分叉其他 Workspace 成员的聊天会话；Workspace 共享不代表聊天会话共享。
- OS-4: 不实现生成队列或对话分支树；并发策略固定为单活跃回合 + `409`。
- OS-5: 不改变 Workspace 文档本身的共享模型，也不重新定义卡片、上传等非会话资源的角色权限；这些路由仍必须改用当前用户身份并依赖现有 membership/上游权限。
- OS-6: 不为旧匿名会话提供客户端认领入口；所有旧会话统一归属已确认的迁移服务账号。
- OS-7: 不保留进程级服务账号作为认证失败 fallback。

## 13. Definition of Done

只有同时满足以下条件，修复才可标记完成：

- 所有 FR 和 NFR 均有实现证据；
- AC-1 至 AC-20 和 EC-1 至 EC-15 均有自动化测试或明确的可重复 smoke test；
- 迁移在旧库夹具和备份副本上成功，失败路径证明原子回滚；
- 所有浏览器可达的 Workspace API 使用 request principal，不再读取全局服务账号身份；
- 跨用户、跨 Workspace、幂等和并发验证通过；
- `just verify` 通过；
- 本规格状态由维护者从 `In Review` 更新为 `Approved` 后，方可开始实现。
