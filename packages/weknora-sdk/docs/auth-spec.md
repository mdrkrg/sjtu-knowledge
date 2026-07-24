# WeKnora SDK JWT 鉴权规格

本文档定义 `@sjtu-knowledge/weknora-sdk` 的 JWT 登录、自动刷新与 Workspace 认证上下文。Workspace 是后端 Tenant 的产品名称；Shared Space 是后端 Organization 的产品名称。

## 1. 背景与目标

当前 SDK 支持 API Key 与静态 Bearer Token。

为支持真实用户调用 API 与切换 Workspace，需要：

1. 增加 `AuthApi`，覆盖 `/auth/*` 端点；
2. 为 `HttpClient` 增加动态 token provider，每请求读取；
3. 实现 `WeKnoraSession`，封装单飞刷新、一次重试与失败清理；
4. 独立建模 Workspace 上下文（后端 header `X-Tenant-ID`），不与 `sharedSpaceId`（Organization-backed Shared Space）混用；
5. 保持 API Key、Tenant/Organization wire routes、headers 与 snake_case response keys 不变。

## 2. 与现有 API Key 鉴权的关系

并存，不替换。后端 `Auth` 中间件按顺序尝试 `Bearer JWT` → `X-API-Key`。

| 维度     | API Key (`X-API-Key`)                          | JWT (`Bearer`)                                         |
| -------- | ---------------------------------------------- | ------------------------------------------------------ |
| 身份     | 绑定租户，无真实用户时合成 `system-<tenantID>` | 真实用户 + 租户成员关系                                |
| 权限     | `FullAccess + Capabilities + KnowledgeBaseIDs` | 租户角色 `owner/admin/contributor/viewer` + 跨租户超管 |
| 租户     | 固定在 key 上                                  | JWT claim，可用 `X-Tenant-ID` 覆盖                     |
| 切换租户 | 不支持                                         | `/auth/switch-tenant` 重签 JWT                         |
| 自动刷新 | 不适用                                         | 401 触发 refresh token 轮换                            |

> **澄清**：JWT 列描述的是 JWT 鉴权路径的权限模型，非 JWT claim。access JWT 只含 `user_id/email/tenant_id/exp/iat/type`。角色、`can_access_all_tenants`、`is_system_admin` 均在请求时由后端从数据库动态解析。SDK **不应**从 JWT 解码这些字段，只能从 `login`/`/auth/me` 响应体读取。

## 3. 后端响应形状（规格依据）

鉴权端点的响应形状**互不兼容**。

### 3.1 `POST /auth/login`、`POST /auth/switch-tenant`、`POST /auth/auto-setup`、`POST /auth/register-by-invite`

返回字段在**顶层**，无 `data` 包装：

```json
{
  "success": true,
  "message": "Login successful",
  "user": {
    "id": "usr-...",
    "username": "alice",
    "email": "alice@example.com",
    "tenant_id": 1,
    "is_active": true,
    "can_access_all_tenants": false,
    "is_system_admin": false,
    "avatar": "",
    "created_at": "...",
    "updated_at": "..."
  },
  "active_tenant": {
    "id": 1,
    "name": "alice's workspace",
    "description": "...",
    "status": "...",
    "business": "...",
    "storage_quota": 0,
    "storage_used": 0,
    "created_at": "...",
    "updated_at": "..."
  },
  "memberships": [{ "tenant_id": 1, "tenant_name": "alice's workspace", "role": "owner" }],
  "token": "eyJ...",
  "refresh_token": "eyJ..."
}
```

注意：

- 字段名是 `active_tenant`，不是 `tenant`。
- `active_tenant` 无 `role` 字段；角色仅存在于 `memberships[].role`。
- `memberships` 始终存在（可能为空数组）。
- 响应体含 `success` 但无 `data`，`http.data()` 返回 `undefined`；须走 `response()` + `JSON.parse`。
- `register-by-invite` 返回 **201 Created**，其余三个端点返回 200 OK（形状一致，状态码不同）。

### 3.2 `POST /auth/refresh`

返回**顶层**，字段名与登录不同：

```json
{
  "success": true,
  "message": "Token refreshed successfully",
  "access_token": "eyJ...",
  "refresh_token": "eyJ..."
}
```

后端会**撤销旧 refresh token**（轮换）。

> **注意**：refresh JWT 不含 `tenant_id` claim。refresh 时后端从用户偏好 `last_active_tenant_id` 重新派生租户，而 `switchTenant` 不更新该偏好。因此 `switchTenant` 后若 401 触发自动刷新，新 access token 的 `tenant_id` 可能回退。SDK 应向应用层提示此行为。

### 3.3 `GET /auth/me`

返回 **envelope 包装**：

```json
{
  "success": true,
  "data": {
    "user": { ... },
    "tenant": { "id": 1, ... } | null,
    "memberships": [...],
    "tenant_required": false,
    "capabilities": { "can_create_tenant": true }
  }
}
```

可用 `http.data()` 解包。

### 3.4 `POST /auth/logout`

返回 `{ "success": true, "message": "Logout successful" }`。后端**撤销该用户所有会话**（不只当前 token）。

### 3.5 `GET /auth/validate`

返回 `{ "success": true, "message": "Token is valid", "user": <UserInfo> }`，顶层无 `data`。

### 3.6 `POST /auth/change-password`

返回 `{ "success": true, "message": "Password changed successfully" }`。

### 3.7 `GET /auth/oidc/config`

公开端点，返回 `{ "success": true, "enabled": true, "provider_display_name": "WeKnora SSO" }`。

### 3.8 `GET /auth/oidc/url?redirect_uri=...`

公开端点，返回 `{ "success": true, "provider_display_name": "...", "authorization_url": "https://idp/...", "state": "..." }`。后端同时设置 `HttpOnly` 的 `weknora_oidc_nonce` Cookie 绑定 `state`。

### 3.9 `GET /auth/oidc/callback`

由 IdP 重定向触发，后端校验 `state` 与 nonce Cookie，换取 IdP token，再 302 重定向到 `/#oidc_result=<base64url(JSON)>`（payload 同登录；`is_new_user` 仅在 `true` 时出现，缺失表示 `false`；字段名为 `tenant`）或 `/#oidc_error=<reason>`。**SDK 不接管此回调**（浏览器顶层导航无法被 SDK 拦截）。

## 4. AuthApi 表面

```ts
// 新文件：packages/weknora-sdk/src/auth.ts

export interface LoginInput {
  email: string;
  password: string;
}

export interface UserPreferences {
  enable_memory?: boolean;
  last_active_tenant_id?: number;
  [key: string]: unknown;
}

/**
 * AuthUser 在两条路径上形状略有差异：
 * - `/auth/login`/`switch-tenant`/`auto-setup`/`register-by-invite` 的 user 对象
 *   额外含 `deleted_at`（始终存在）。
 * - `/auth/me` 的 user 对象不含 `deleted_at`。
 * 此接口描述两者共有字段；索引签名容忍未声明的额外字段。
 */
export interface AuthUser {
  id: string;
  username: string;
  email: string;
  tenant_id: number;
  is_active: boolean;
  can_access_all_tenants: boolean;
  is_system_admin: boolean;
  avatar: string;
  preferences: UserPreferences;
  created_at: string;
  updated_at: string;
  [key: string]: unknown;
}

/** Backend Tenant response represented in the SDK as a Workspace. */
export interface WorkspaceInfo {
  id: number;
  name: string;
  description: string;
  status: string;
  business: string;
  storage_quota: number;
  storage_used: number;
  created_at: string;
  updated_at: string;
  [key: string]: unknown;
}

export interface WorkspaceMembership {
  tenant_id: number;
  tenant_name: string;
  role: string;
}

export interface AuthCapabilities {
  can_create_tenant: boolean;
}

/** Backend tenant keys are retained as wire fields. */
export interface LoginResult {
  success: boolean;
  message?: string;
  user?: AuthUser;
  active_tenant?: WorkspaceInfo | null;
  memberships: WorkspaceMembership[];
  token?: string;
  refresh_token?: string;
}

/** /auth/refresh 顶层响应，字段名与 LoginResult 不同 */
export interface RefreshResult {
  success: boolean;
  message?: string;
  access_token?: string;
  refresh_token?: string;
}

/** /auth/me envelope-unwrapped data; tenant keys are backend wire fields. */
export interface CurrentUserData {
  user: AuthUser;
  tenant: WorkspaceInfo | null;
  memberships: WorkspaceMembership[];
  tenant_required: boolean;
  capabilities: AuthCapabilities;
}

export interface OIDCConfig {
  enabled: boolean;
  provider_display_name?: string;
}

export interface OIDCAuthorizationURL {
  authorization_url: string;
  state: string;
  provider_display_name?: string;
}

export class AuthApi {
  constructor(private http: HttpClient) {}

  /** POST /auth/login - 顶层响应，不能走 http.data() */
  login(input: LoginInput): Promise<LoginResult>;

  /** POST /auth/refresh - 顶层响应，字段名 access_token/refresh_token */
  refresh(refreshToken: string): Promise<RefreshResult>;

  /** GET /auth/me - envelope 包装，可用 http.data() */
  me(): Promise<CurrentUserData>;

  /** POST /auth/logout - 撤销该用户所有会话 */
  logout(): Promise<void>;

  /** POST /auth/switch-tenant; Workspace is sent as backend tenant_id. */
  switchWorkspace(workspaceId: number, refreshToken?: string): Promise<LoginResult>;

  /** GET /auth/validate - 顶层返回 user */
  validate(): Promise<{ success: boolean; user?: AuthUser }>;

  /** POST /auth/change-password - body: { old_password, new_password } */
  changePassword(oldPassword: string, newPassword: string): Promise<void>;

  /** GET /auth/oidc/config - 公开 */
  getOIDCConfig(): Promise<OIDCConfig>;

  /** GET /auth/oidc/url?redirect_uri=... - 公开；后端同时设 nonce Cookie */
  getOIDCAuthorizationURL(redirectUri: string): Promise<OIDCAuthorizationURL>;
}
```

**WeKnoraClient 增加 `auth` 字段**：

```ts
export class WeKnoraClient {
  readonly auth: AuthApi;
  // ...既有字段
}
```

`AuthApi` 内部实现要点：

- 除 `me()` 外，均用 `http.response()` + `JSON.parse`（见 §3.1）。
- `me()` 用 `http.data<CurrentUserData>("auth/me")`。
- 这些方法不进入自动刷新流程（见 §6.1）。§6.1 跳过列表已扩展覆盖所有 `AuthApi` 端点。

**v1 不暴露的端点**：`POST /auth/auto-setup`（仅 lite 版，非 lite 返回 403）与 `POST /auth/register-by-invite`（共享令牌授权注册）也返回此形状，但 v1 不在 `AuthApi` 暴露。需要时再添加 `autoSetup()` 与 `registerByInvite(token, input)`。

## 5. Token Provider 与动态 HttpClient

```ts
export interface TokenProvider {
  getAccessToken(): Promise<string | null>;
  getRefreshToken?(): Promise<string | null>;
  setTokens(accessToken: string, refreshToken: string): Promise<void>;
  clear(): Promise<void>;
}

export interface WorkspaceProvider {
  getWorkspaceId(): Promise<number | null>;
  setWorkspaceId(id: number | null): Promise<void>;
}
```

`WeKnoraAuth` 联合类型扩展第三个变体（编译期强制互斥，无需运行时 guard）：

```ts
export type WeKnoraAuth =
  | { apiKey: string; token?: never; tokenProvider?: never; workspaceProvider?: never }
  | { apiKey?: never; token: string; tokenProvider?: never; workspaceProvider?: never }
  | { apiKey?: never; token?: never; tokenProvider: TokenProvider; workspaceProvider?: WorkspaceProvider }
  | { apiKey?: undefined; token?: undefined; tokenProvider?: undefined; workspaceProvider?: undefined };
```

优先级：

1. `tokenProvider` 存在 → 每请求通过 `ky` `beforeRequest` hook 注入 `Authorization: Bearer <getAccessToken()>`。
2. `tokenProvider` 不存在但 `token` 存在 → 沿用构造时静态 header（向后兼容）。
3. `apiKey` 存在 → `X-API-Key`，与 1/2 互斥（上述联合类型编译期强制）。

`workspaceProvider` 独立于 `sharedSpaceId`（见 §7）。

`HttpClient` 构造改造（delta）：

```ts
export class HttpClient {
  private readonly tokenProvider?: TokenProvider;
  private readonly workspaceProvider?: WorkspaceProvider;

  constructor(config: WeKnoraClientConfig) {
    this.tokenProvider = config.tokenProvider;
    this.workspaceProvider = config.workspaceProvider;
    this.ky = ky.create({
      // ...既有字段不变
      hooks: {
        beforeRequest: [
          async (request) => {
            if (this.tokenProvider) {
              const token = await this.tokenProvider.getAccessToken();
              if (token) request.headers.set("Authorization", `Bearer ${token}`);
            }
            const workspaceId = await this.workspaceProvider?.getWorkspaceId();
            if (workspaceId !== null && workspaceId !== undefined) {
              request.headers.set("X-Tenant-ID", String(workspaceId));
            }
          },
        ],
      },
    });
  }
}
```

## 6. WeKnoraSession：单飞刷新 + 一次重试

```ts
export interface SessionConfig {
  baseUrl: string;
  tokenStore: TokenProvider;
  workspaceStore?: WorkspaceProvider;
  apiPrefix?: string;
  fetch?: typeof globalThis.fetch;
  timeout?: number | false;
}

export class WeKnoraSession {
  readonly client: WeKnoraClient;
  async login(input: LoginInput): Promise<LoginResult>;
  async logout(): Promise<void>;
  setWorkspace(id: number | null): Promise<void>;
  switchWorkspace(workspaceId: number, refreshToken?: string): Promise<LoginResult>;
}
```

核心行为（必须全部满足）：

1. **仅业务请求的第一次 401 触发刷新**：`afterResponse` hook 检测 `response.status === 401`，跳过 §6.1 列出的路径（substring 匹配）。
2. **单飞**：多个并发 401 共用同一个 `refreshPromise`；后续 401 `await` 该 Promise 后用新 token 重放。
3. **原子更新**：刷新成功后 `tokenStore.setTokens(access_token, refresh_token)` 写入两个 token，再重放原请求。
4. **一次重放**：原请求最多重试一次（用内部 `_retried` 标记）；第二次 401 直接抛出。
5. **刷新失败清理**：`refresh` 返回 `success: false` 或抛错 → `tokenStore.clear()` → 抛 `WeKnoraAuthError`；所有挂起的 401 请求 reject。
6. **API Key 客户端不触发**：`tokenProvider` 未配置时，`afterResponse` hook 直接返回，不做刷新。
7. **请求体重放**：重放应从原始 `init.body` 重新构造 `Request`，不依赖 `request.clone()`（clone 会 tee 底层流，对 body 已被消费的 SSE/上传请求会静默丢 body）。
8. **refresh 请求绕过 `afterResponse` hook**：`AuthApi.refresh` 直接走 `fetchFn`，不进入 `afterResponse` hook。

`WeKnoraAuthError`：`Error` 子类，带可选 `code` 字段；refresh 失败时抛出，应用层据此跳转登录页。

### 6.1 不自动刷新的路径

匹配规则：substring 匹配 `request.url`。`/auth/register` 覆盖 `/auth/register-by-invite`。

```
/auth/auto-setup          # 公开
/auth/login               # 公开
/auth/register            # 公开，覆盖 register-by-invite
/auth/oidc/               # 公开
/auth/invitations/lookup  # 公开
/api/v1/embed/            # 公开
/auth/refresh             # 防递归刷新
/auth/logout              # 防注销触发刷新循环
# §4 扩展：AuthApi 方法本身用于鉴权状态管理或凭据变更，401 不应触发刷新+重放
/auth/me
/auth/switch-tenant
/auth/validate
/auth/change-password
```

> **原因**：上表中除 `/auth/logout` 外的前 7 项均为公开端点。`/auth/logout` 是已认证但租户可选端点，列入跳过列表是为防止 logout 的 401 触发刷新循环。后 4 项是 §4 要求的扩展：这些端点的 401 若触发刷新 + 重放会导致语义矛盾（如 `/auth/validate` 401 表示 token 已失效，但刷新后重放会掩盖该结果；`/auth/switch-tenant` 401 后刷新可能使 `tenant_id` 回退至 `last_active_tenant_id`，见 §3.2 注）。

### 6.2 `login` / `logout` 状态管理

`WeKnoraSession` 的 `login` 与 `logout` 方法在调用 `AuthApi` 之后负责更新本地 `tokenStore` 与 `tenantStore`：

- **`login(input)`**：成功时 `tokenStore.setTokens(token, refresh_token)`。**不写 `tenantStore`**——新 JWT 的 `tenant_id` claim 已是权威值，`tenantStore` 返回 `null` 时后端按 §5 回退到该 claim（见 §5 `tenantProvider.getTenantId()` 说明）。
- **`logout()`**：`tokenStore.clear()` **且** `tenantStore.setTenantId(null)`。后端撤销该用户所有会话（§3.4），本地需同时清除租户选择，防止跨用户复用同一 `tenantStore` 实例时残留的 `X-Tenant-ID` 覆盖下一个登录用户的 JWT `tenant_id`。

## 7. Workspace 与 Shared Space 边界

`workspaceProvider` 不复用 `sharedSpaceId`：

| SDK 字段 | 产品语义 | 后端 wire contract | 切换方式 |
| --- | --- | --- | --- |
| `sharedSpaceId` | Organization-backed Shared Space | `/organizations` 路由、`organization_id` 等字段 | `client.withSharedSpace(id)` |
| `workspaceProvider.getWorkspaceId()` | Tenant-backed Workspace | `X-Tenant-ID`、`tenant_id` 等字段 | `session.setWorkspace(id)` |

`switchWorkspace(workspaceId, refreshToken?)` 依次调用 `client.auth.switchWorkspace`（后端仍请求 `/auth/switch-tenant` 并发送 `{ tenant_id: workspaceId }`）、`tokenStore.setTokens` 和 `workspaceStore.setWorkspaceId`。Shared Space 选择不改变 `X-Tenant-ID`。

## 8. 行为测试要求

新增 `packages/weknora-sdk/src/auth.test.ts`，沿用既有测试模式。Session 测试使用 mock `TokenProvider`/`WorkspaceProvider`：

```ts
const workspaceStore: WorkspaceProvider = {
  workspaceId: null as number | null,
  async getWorkspaceId() {
    return this.workspaceId;
  },
  async setWorkspaceId(id) {
    this.workspaceId = id;
  },
};
const session = new WeKnoraSession({
  baseUrl: "https://weknora.test/",
  tokenStore,
  workspaceStore,
  fetch,
});
```

401 刷新测试的 responder 需按 URL 与 Authorization 分派多次响应，例如测试 6：

```ts
const { requests, session, tokenStore } = mockSession((req) => {
  if (req.url.endsWith("/auth/refresh"))
    return json({ success: true, access_token: "access-2", refresh_token: "refresh-2" });
  return json(
    { success: true, data: [] },
    req.headers.get("Authorization") === "Bearer access-1" ? { status: 401 } : {},
  );
});
```

| #   | 场景                                               | mock 响应                                                                 | 断言                                                                                      |
| --- | -------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| 1   | `auth.login` 发送正确 body                         | §3.1 形状（`success:true`/`token`/`refresh_token`/`active_tenant`/`memberships`） | POST `/auth/login`，body 含 `email`/`password`；返回 `LoginResult`；`tokenStore.access` 更新 |
| 2   | `auth.refresh` 发送 `refreshToken` 字段            | §3.2 形状（`success:true`/`access_token`/`refresh_token`）                 | POST `/auth/refresh`，body 含 `refreshToken`（驼峰）；返回 `RefreshResult`                |
| 3   | `auth.me` 解包 envelope                            | §3.3 形状（`{success,data:{user,tenant,memberships,tenant_required,capabilities}}`） | GET `/auth/me`；返回 `CurrentUserData`                                                   |
| 4   | `auth.logout` 携带 Bearer                          | `{success:true,message:"Logout successful"}`                             | POST `/auth/logout`，header 含 `Authorization: Bearer`                                    |
| 5   | `auth.switchWorkspace` 发送 `tenant_id`           | §3.1 形状                                                                | POST `/auth/switch-tenant`，body 含 `tenant_id`；返回 `LoginResult`                      |
| 6   | 业务请求 401 触发一次刷新 + 一次重放               | 首次 401 + `/auth/refresh` 200 + 重放 200                                | `/auth/refresh` 被调一次；重放请求 `Authorization` 为新 token；最终成功                   |
| 7   | 两个并发 401 共用一次刷新                          | 首次 401 + `/auth/refresh` 200 + 重放 200                                | `/auth/refresh` 只被调用一次（`Promise.all` 并发）；两个请求都成功                        |
| 8   | 刷新失败清空 token + 抛 `WeKnoraAuthError`         | 首次 401 + `/auth/refresh` 401                                           | `tokenStore.cleared === true`；挂起请求 reject `WeKnoraAuthError`                        |
| 9   | `/auth/login` 与 `/auth/refresh` 的 401 不触发刷新 | `/auth/login` 401 或 `/auth/refresh` 401                                 | 直接抛错，不调 `/auth/refresh`                                                            |
| 10  | API Key 客户端不触发刷新                           | 业务请求 401                                                             | 不调 `/auth/refresh`；直接抛 `WeKnoraApiError`                                           |
| 11  | 重放保留原请求 body                                | 首次 401 + `/auth/refresh` 200 + 重放 200                                | 重放请求的 body 与原请求一致（`await request.json()` 深比较）                              |
| 12  | `setWorkspace(id)` 设置 `X-Tenant-ID`             | 业务 200                                                                 | `session.setWorkspace(5)` 后请求 header 含 `X-Tenant-ID: 5`                              |
| 13  | `setWorkspace(null)` 移除 `X-Tenant-ID`           | 业务 200                                                                 | `session.setWorkspace(null)` 后请求无 `X-Tenant-ID`                                      |
| 14  | `switchWorkspace` 原子更新 token + Workspace      | §3.1 形状                                                                | 调用后 `tokenStore.access` 与 `workspaceStore.workspaceId` 均为目标值                     |
| 15  | `auth.getOIDCConfig` 与 `getOIDCAuthorizationURL`  | §3.7 / §3.8 形状                                                         | GET 公开端点；返回 `enabled` / `authorization_url`                                        |
