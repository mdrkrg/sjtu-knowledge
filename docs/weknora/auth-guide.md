# 通过 weknora-sdk 进行登录鉴权

本文档描述前端/客户端如何调用 `@sjtu-knowledge/weknora-sdk` 完成 WeKnora 用户登录、Token 持久化、自动刷新与租户切换。SDK 内部规格见 [`packages/weknora-sdk/docs/auth-spec.md`](../../packages/weknora-sdk/docs/auth-spec.md)。

WeKnora 支持两种登录形态，最终都颁发 `access_token` + `refresh_token`（JWT），后续业务请求携带 `Authorization: Bearer <access_token>`：

| 形态     | SDK 入口                                                    | 适用场景                  |
| -------- | ----------------------------------------------------------- | ------------------------- |
| 邮箱密码 | `session.login({ email, password })`                        | 有 WeKnora 本地账号的用户 |
| OIDC SSO | `client.auth.getOIDCConfig()` + `getOIDCAuthorizationURL()` | 企业 SSO（启用时）        |

API Key（`X-API-Key`）静态客户端与 JWT 客户端是两条独立路径，可并存（见 §10）。

## 1. 安装与构造

```bash
pnpm add @sjtu-knowledge/weknora-sdk
```

### 1.1 静态 API Key 客户端（无登录态）

适用于服务端脚本或 CLI：

```ts
import { WeKnoraClient } from "@sjtu-knowledge/weknora-sdk";

const client = new WeKnoraClient({
  baseUrl: "https://weknora.example.com",
  apiKey: process.env.WEKNORA_API_KEY!, // X-API-Key
});
const kbs = await client.knowledgeBases.list();
```

API Key 客户端不触发自动刷新，也不支持切换租户。

### 1.2 JWT 会话客户端（本指南主线）

```ts
import { WeKnoraSession } from "@sjtu-knowledge/weknora-sdk";
import type { TokenProvider, WorkspaceProvider } from "@sjtu-knowledge/weknora-sdk";

const baseUrl = "https://weknora.example.com";
const tokenStore: TokenProvider = createTokenStore(); // 自行实现，见 §4
const workspaceStore: WorkspaceProvider = createWorkspaceStore(); // 自行实现，见 §4.2

const session = new WeKnoraSession({ baseUrl, tokenStore, workspaceStore });

// session.client 已注入 tokenProvider / workspaceProvider，
// 每个业务请求会自动带上 Authorization 与 X-Tenant-ID
await session.client.knowledgeBases.list();
```

`WeKnoraSession` 内部：

- 构造一个 `WeKnoraClient`，其 `HttpClient` 通过 `beforeRequest` hook 每请求从 `tokenStore` 读 access token、从 `workspaceStore` 读 Workspace ID。
- 注册 `afterResponse` hook 处理 401：单飞刷新 + 一次重放（见 §6）。
- 暴露 `login` / `logout` / `setWorkspace` 等会话级方法。

## 2. 邮箱密码登录

```ts
const result = await session.login({ email: "alice@example.com", password: "secret123" });

// result.success === true；session 已自动将 token / refresh_token 写入 tokenStore
// result.active_tenant / result.memberships 供 UI 渲染租户切换器
console.log(result.user, result.active_tenant, result.memberships);
```

`session.login()` 内部：

1. 调 `POST /auth/login`，返回顶层 `LoginResult`（字段 `active_tenant`、`token`、`refresh_token`、`memberships`）。
2. 成功时 `tokenStore.setTokens(token, refresh_token)`。
3. 返回原始 `LoginResult` 给调用方。

`login` **不写 `workspaceStore`**：新 JWT 的 `tenant_id` claim 已是权威租户标识，`workspaceStore` 返回 `null` 时后端按 §5 回退到该 claim。应用层若需切换 Workspace，用 `session.setWorkspace(id)` 或 `session.switchWorkspace(id)`（见 §7）。

**失败处理**：邮箱/密码错误 → 后端返回 401，`AuthApi.login` 抛 `WeKnoraApiError`（登录路径不进入自动刷新，见 §6）。调用方用 `try/catch` 处理：

```ts
try {
  const result = await session.login({ email, password });
  // result.success === true
} catch (e) {
  // e instanceof WeKnoraApiError，e.message 含后端错误信息
}
```

## 3. OIDC SSO 登录

OIDC 是**后端中介的授权码流程**，带 `state` + `nonce` Cookie 绑定。SDK 只覆盖前两步（判断启用、获取跳转地址）；回调是后端 302 + URL hash，浏览器顶层导航无法被 SDK 拦截，需客户端自行解码 hash 后回填 tokenStore。

### 3.1 判断 SSO 是否启用

```ts
const cfg = await session.client.auth.getOIDCConfig();
if (cfg.enabled) {
  // 渲染 SSO 按钮，文案用 cfg.provider_display_name
}
```

### 3.2 获取授权 URL 并跳转

```ts
const callbackUrl = `${window.location.origin}/api/v1/auth/oidc/callback`; // 后端回调
const { authorization_url } = await session.client.auth.getOIDCAuthorizationURL(callbackUrl);
window.location.href = authorization_url; // 顶层导航，保留 nonce Cookie
```

注意：

- `redirect_uri` 必须指向**后端回调** `${origin}/api/v1/auth/oidc/callback`，不是前端路由。
- `getOIDCAuthorizationURL` 会触发后端设置 `HttpOnly` 的 `weknora_oidc_nonce` Cookie。必须用浏览器顶层导航（或带 `credentials: 'include'` 的同源请求），否则 Cookie 丢失，回调时 state 校验失败。

### 3.3 消费回调

用户在 IdP 完成认证后，IdP 重定向回后端 `/auth/oidc/callback`，后端校验 state、换取 IdP token、完成登录，再 302 到 `/#oidc_result=<base64url(JSON)>` 或 `/#oidc_error=<reason>`。前端在应用挂载时检查 hash：

```ts
import type { OIDCCallbackPayload } from "@sjtu-knowledge/weknora-sdk";

async function consumeOIDCCallback(session: WeKnoraSession, tokenStore: TokenProvider) {
  const hash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
  const params = new URLSearchParams(hash);
  const oidcError = params.get("oidc_error");
  const oidcResult = params.get("oidc_result");

  if (oidcError) {
    window.history.replaceState({}, document.title, "/");
    throw new Error(params.get("oidc_error_description") ?? oidcError);
  }
  if (!oidcResult) return; // 不是 OIDC 回调，正常进入应用

  const payload = decodeBase64UrlJSON<OIDCCallbackPayload>(oidcResult);
  window.history.replaceState({}, document.title, "/");

  if (!payload.success || !payload.token) throw new Error(payload.message ?? "OIDC login failed");

  // 回填 tokenStore（调用方持有引用，session.tokenStore 是 private）
  await tokenStore.setTokens(payload.token, payload.refresh_token);
  if (payload.tenant) await session.setWorkspace(payload.tenant.id);

  // 用 /auth/me 补全 user / tenant / memberships / capabilities
  const me = await session.client.auth.me();
  // ...更新 UI 状态
}

// 参考实现：base64url JSON 解码
// SDK 不内置此工具——base64url 解码与 hash 解析属于浏览器/运行时职责。
// 调用方可按需实现，以下为最小参考。
function decodeBase64UrlJSON<T = unknown>(encoded: string): T {
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}
```

## 4. Token 存储适配器

SDK 核心不读写 `localStorage`，也不内置 `TokenProvider` 实现——仅定义 `TokenProvider` 接口（见 `auth-spec.md` §5）。以下是参考实现：

### 4.1 内存适配器（Node / CLI / 测试）

```ts
import type { TokenProvider } from "@sjtu-knowledge/weknora-sdk";

class MemoryTokenStore implements TokenProvider {
  private access = "";
  private refresh = "";
  async getAccessToken() { return this.access || null; }
  async getRefreshToken() { return this.refresh || null; }
  async setTokens(access: string, refresh: string) { this.access = access; this.refresh = refresh; }
  async clear() { this.access = ""; this.refresh = ""; }
}

const tokenStore = new MemoryTokenStore();
```

### 4.2 浏览器 localStorage 适配器

```ts
import type { TokenProvider } from "@sjtu-knowledge/weknora-sdk";

class LocalStorageTokenStore implements TokenProvider {
  constructor(
    private readonly accessKey = "weknora_access_token",
    private readonly refreshKey = "weknora_refresh_token",
  ) {}
  async getAccessToken() { return localStorage.getItem(this.accessKey); }
  async getRefreshToken() { return localStorage.getItem(this.refreshKey); }
  async setTokens(access: string, refresh: string) {
    localStorage.setItem(this.accessKey, access);
    localStorage.setItem(this.refreshKey, refresh);
  }
  async clear() {
    localStorage.removeItem(this.accessKey);
    localStorage.removeItem(this.refreshKey);
  }
}

const tokenStore = new LocalStorageTokenStore();
```

Workspace 存储需自行实现（SDK 仅提供 `WorkspaceProvider` 接口）：

```ts
import type { WorkspaceProvider } from "@sjtu-knowledge/weknora-sdk";

class LocalStorageWorkspaceStore implements WorkspaceProvider {
  constructor(private readonly key = "weknora_selected_workspace_id") {}
  async getWorkspaceId(): Promise<number | null> {
    const value = localStorage.getItem(this.key);
    return value ? Number(value) : null;
  }
  async setWorkspaceId(id: number | null): Promise<void> {
    if (id === null) localStorage.removeItem(this.key);
    else localStorage.setItem(this.key, String(id));
  }
}
```

**安全提示**：`localStorage` 存 refresh token 有 XSS 风险。高安全场景应由 BFF 用 HttpOnly + SameSite Cookie 代替，此时 `TokenProvider` 实现改为从 cookie 读取（需服务端注入），超出本指南范围。

## 5. 后续业务请求

`session.client` 已自动注入鉴权头，业务代码无需手动设置：

```ts
const kbs = await session.client.knowledgeBases.list();
const page = await session.client.knowledge.list(kbs[0].id, { page: 1, pageSize: 20 });
const me = await session.client.auth.me();
```

每个请求会附加：

- `Authorization: Bearer <access_token>`（必带，从 tokenStore 读）
- `X-Tenant-ID: <workspaceId>`（当 workspaceStore 返回非 null 时带；返回 null 时不设，后端回退到 JWT claim）

`X-Tenant-ID` 与 `organizationId` 是两个独立概念：

| 概念             | 方法                           | 头部                           | 含义                |
| ---------------- | ------------------------------ | ------------------------------ | ------------------- |
| `workspaceId`    | `session.setWorkspace(id)`     | `X-Tenant-ID`                  | 服务端认证 Workspace |
| `organizationId` | `client.withWorkspace(id)`     | 路径参数 / `X-Organization-ID` | 产品 Workspace 选择 |

切换 Workspace 用 `session.setWorkspace` 或 `session.client.auth.switchWorkspace`（见 §7），**不要**用 `client.withWorkspace`。

## 6. 自动刷新与 401 重试

`access_token` 过期后业务请求返回 401。`WeKnoraSession` 内置处理，业务代码通常无需关心：

1. **公开端点 + AuthApi 端点不刷新**：`/auth/login`、`/auth/register*`、`/auth/oidc/*`、`/auth/invitations/*`、`/auth/auto-setup`、`/auth/refresh`、`/auth/logout`、`/api/v1/embed/*`、以及 `/auth/me`、`/auth/switch-tenant`、`/auth/validate`、`/auth/change-password` 的 401 直接抛错（见 `auth-spec.md` §6.1）。
2. **单飞**：同时多个 401 只发起**一次** `POST /auth/refresh`，其余请求挂起等待同一 Promise。
3. **原子更新**：刷新成功后 `tokenStore.setTokens(access_token, refresh_token)` 写入两个 token，再重放原请求。
4. **轮换**：旧 refresh token 立即作废。SDK 保证不并发使用旧 token。
5. **一次重放**：原请求最多重试一次；第二次 401 直接抛 `WeKnoraApiError`。
6. **刷新失败**：`tokenStore.clear()` + 抛 `WeKnoraAuthError`；所有挂起请求 reject。应用层应捕获此错误并跳转登录页。
7. **请求体重放**：SDK 从原始 `init.body` 重新构造 `Request`，不依赖 `request.clone()`（clone 会 tee 底层流，对 body 已被消费的 SSE/上传请求会静默丢 body）。
8. **API Key 客户端不触发**：`new WeKnoraClient({ baseUrl, apiKey })` 的 401 直接抛，不调 refresh。

应用层典型处理：

```ts
try {
  await session.client.knowledgeBases.list();
} catch (e) {
  if (e instanceof WeKnoraAuthError) {
    // refresh 失败，tokenStore 已清空
    router.replace("/login");
  } else {
    // 其他业务错误
  }
}
```

## 7. 切换 Workspace

```ts
const result = await session.switchWorkspace(targetWorkspaceId);
// 内部流程：
// 1. POST /auth/switch-tenant { tenant_id, refresh_token? }
// 2. 后端重签 JWT（绑定目标 Workspace），返回新 token / refresh_token / active_tenant / memberships
// 3. session 原子更新 tokenStore + workspaceStore
// 4. 返回 LoginResult
```

`session` 会自动：

- `tokenStore.setTokens(result.token, result.refresh_token)`。
- `workspaceStore.setWorkspaceId(targetWorkspaceId)`。

要求用户在目标 Workspace 有 active membership，否则后端返回 403。

若只想切换 `X-Tenant-ID` 而不重签 JWT（例如超管访问其他 Workspace），用 `session.setWorkspace(id)` 即可——后端会校验 `IsTenantAccessible` 后接受 header 覆盖。

## 8. 登出

```ts
await session.logout();
// 内部：
// 1. POST /auth/logout（带当前 Bearer token）
// 2. 后端撤销该用户所有会话（不只当前 token）
// 3. tokenStore.clear() + workspaceStore.setWorkspaceId(null)
```

后端会撤销该用户的**所有** session，因此登出后 refresh token 也会失效。应用层应同时清除本地 UI 状态并跳转登录页。

## 9. 服务端集成（`apps/web`）

`apps/web` 使用进程级服务账号会话。仅在服务端模块中读取环境变量，登录得到的 access/refresh token 仅存于进程内存，并由 `WeKnoraSession` 自动刷新：

```dotenv
WEKNORA_BASE_URL=https://weknora.example.com
WEKNORA_EMAIL=service-account@example.com
WEKNORA_PASSWORD=replace-with-a-secret
```

真实密码不得提交，也不会发送到浏览器。进程重启会重新登录；此临时服务账号模式不适用于按终端用户隔离身份的应用。

Web 服务仅创建一个 `WeKnoraSession`；文档、聊天和图片请求都复用其 `client`，不读取 `WEKNORA_API_KEY`，也不在路由中重新登录。

服务端渲染中如需按终端用户隔离身份，应由 BFF 从 HttpOnly Cookie 读取 token 后注入请求级 session store。这是不同的身份边界改造，不能复用 `apps/web` 的进程级服务账号会话。

## 10. API Key 客户端共存

API Key 与 JWT 是两条独立路径，可在同一应用并存：

```ts
// 管理后台用 API Key（服务端）
const adminClient = new WeKnoraClient({ baseUrl, apiKey: ADMIN_KEY });

// 用户前端用 JWT 会话
const userSession = new WeKnoraSession({ baseUrl, tokenStore, workspaceStore });
```

后端 `Auth` 中间件按顺序尝试 `Bearer JWT` → `X-API-Key`，两者权限模型不同：

- API Key：`FullAccess + Capabilities + KnowledgeBaseIDs`，路由级 `APIKeyRouteAuthorizer` 策略。
- JWT：租户角色 `owner/admin/contributor/viewer` + 跨租户超管。

不要假设用 JWT 替换 API Key 后权限完全等价——某些仅 API Key 可用的路由（如 key 管理）对 JWT 用户不可见。

## 11. 端到端流程速查

### 邮箱密码

```
session.login({ email, password })
  → POST /auth/login → tokenStore.setTokens
  → session.client.* 业务调用（自动带 Bearer + X-Tenant-ID，后者由 workspaceStore 决定）
  → 401 时自动 refresh + 重放（单飞）
  → session.logout() → POST /auth/logout → tokenStore.clear() → workspaceStore.setWorkspaceId(null)
```

### OIDC SSO

```
client.auth.getOIDCConfig() → 判断 enabled
client.auth.getOIDCAuthorizationURL(callback) → 拿 authorization_url
window.location.href = authorization_url → IdP 登录
IdP → /auth/oidc/callback → 后端 302 → /#oidc_result=<base64url>
前端解码 hash → tokenStore.setTokens → session.client.auth.me() 补全
→ 后续同邮箱密码流程
```

## 12. 错误类型对照

| SDK 类型                                     | 触发场景                                                  | 应用层处理               |
| -------------------------------------------- | --------------------------------------------------------- | ------------------------ |
| `WeKnoraApiError`                            | HTTP 非 2xx 或 `success: false` envelope                  | 按业务错误展示           |
| `WeKnoraAuthError`                           | 自动刷新失败（refresh 401 / 网络错误 / 无 refresh token） | 清除 UI 登录态，跳登录页 |
| `WeKnoraApiError` (status=401, 来自业务请求) | API Key 客户端的 401，或刷新后第二次 401                  | 提示重新登录             |

## 13. 安全注意

- `refresh_token` 放 `localStorage` 有 XSS 风险；高安全要求应改 HttpOnly + SameSite Cookie + BFF。
- OIDC `redirect_uri` 必须指向受信任的同源后端回调，避免开放重定向。
- OIDC `state` 校验依赖 nonce Cookie，`getOIDCAuthorizationURL` 必须在浏览器顶层发起（或带 `credentials: 'include'`）。
- `apps/web` 改为用户登录后，全局共享 API Key 客户端必须废弃，否则身份串用。
- 后端登出撤销所有会话，不能假设仅当前 token 失效。

## 14. OIDC 参考：载荷与端点

本节作为 §3（SDK 使用侧）的补充，说明回调载荷结构和相关端点。

### 14.1 整体设计

1. OIDC Provider 的 token 只用于后端识别用户——Provider 的 `access_token` / `id_token` 不对外暴露。
2. 后端用 email 关联本地用户：已存在则复用，不存在则自动创建账号和默认租户（首次 OIDC 登录无需预建号）。已禁用的用户登录会失败。
3. 后端签发 WeKnora JWT（`token` + `refresh_token`）后通过 URL hash 回传，SDK 后续流程与邮箱密码登录一致。

### 14.2 回调载荷

后端完成 OIDC 认证后 302 到 `/#oidc_result=<base64url(JSON)>` 或 `/#oidc_error=<reason>`。

**成功载荷** — 类型对应 SDK 导出的 `OIDCCallbackPayload`：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `success` | `true` | 始终为 true |
| `token` | `string` | WeKnora JWT access_token |
| `refresh_token` | `string` | WeKnora JWT refresh_token |
| `is_new_user` | `true?` | 首次 OIDC 登录自动创建用户时为 `true`；已有用户响应会省略该字段，等价于 `false` |
| `message` | `string?` | 可选提示 |
| `tenant` | `{ id: number; name: string }?` | 默认租户 |

与 `LoginResult` 不同：`OIDCCallbackPayload` 不含 `memberships`，需在 `tokenStore.setTokens` 后调 `AuthApi.me()` 补全（见 §3.3）。

**失败载荷**：

| error 值 | 说明 |
| --- | --- |
| `missing_code` | Provider 回调未携带 `code` |
| `invalid_state` | state 解码失败或 `redirect_uri` 为空 |
| Provider 透传 | Provider 拒绝授权等场景，附带 `oidc_error_description` |

### 14.3 端点速查

| 端点 | 方法 | SDK 方法 | 公开 | 说明 |
| --- | --- | --- | --- | --- |
| `/auth/oidc/config` | GET | `AuthApi.getOIDCConfig()` | 是 | 返回 `OIDCConfig` |
| `/auth/oidc/url` | GET | `AuthApi.getOIDCAuthorizationURL(redirectUri)` | 是 | 返回 `OIDCAuthorizationURL`，设 nonce Cookie |
| `/auth/oidc/callback` | GET | 无（Provider 回调） | 是 | Provider 认证完成后回调 |

三者均在 SDK `REFRESH_SKIP_LIST` 中，401 不触发自动刷新。

### 14.4 注意事项

1. **`redirect_uri` 必须严格匹配**：Provider 端注册的回调 URI 必须与前端传给 `getOIDCAuthorizationURL` 的参数完全一致（协议、域名、端口、路径）。多入口（`localhost:5173` vs `localhost`）需在 Provider 白名单中逐一注册。
2. **Provider 错误使用 hash 透传**：拒绝授权等场景不会返回 JSON，而是 302 到 `/#oidc_error=...`，需按 §3.3 的 `oidcError` 分支处理。
3. **`me()` 是必选步骤**：回调载荷不含 `memberships`，`setTokens` 后必须调 `AuthApi.me()` 才能获得完整的用户/租户列表。
4. **state 无服务端持久化**：当前实现中 state 主要用于传递上下文和基本防错，不是完整的防重放机制。
5. **邮箱是本地账号关联主键**：若 Provider 不返回 email 且未配置 `OIDC_AUTH_EMAIL_FALLBACK_DOMAIN`，登录会失败。

详细后端流程与配置项参见 [OIDC 认证调用流程文档](https://github.com/Tencent/WeKnora/blob/main/docs/OIDC%E8%AE%A4%E8%AF%81%E8%B0%83%E7%94%A8%E6%B5%81%E7%A8%8B.md)。
