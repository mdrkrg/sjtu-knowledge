# OAuth（OIDC）登录规格

**Status:** Approved
**Author:** Oh My Pi
**Date:** 2026-07-24
**Reviewers:** 项目维护者
- **适用范围：** `apps/web`、`@sjtu-knowledge/weknora-sdk`
- **关联规格：** [`session-management-repair-spec.md`](../web/conversation/session-management-repair-spec.md)、[`auth-spec.md`](../../packages/weknora-sdk/docs/auth-spec.md)

## Context — 背景与结论

当前 Web 应用只提供邮箱密码登录。浏览器将凭据提交给同源 BFF；BFF 使用 WeKnora SDK 登录并调用 `auth.me()` 验证主体，然后把 access token 与 refresh token 加密保存在 `app_auth_sessions`，浏览器只持有 HttpOnly 不透明应用会话 Cookie。

当前 SDK 新增的并非任意 OAuth provider 抽象，而是 WeKnora 的 **OIDC（基于 OAuth 2.0 Authorization Code）** 契约：

- `auth.getOIDCConfig()` 读取是否启用和 provider 展示名；
- `auth.getOIDCAuthorizationURL(redirectUri)` 返回 IdP 授权地址与 `state`，同时 WeKnora 响应设置 `weknora_oidc_nonce` HttpOnly Cookie；
- WeKnora `/auth/oidc/callback` 校验 `state` 与 nonce、交换 code，并用 302 Location fragment 返回 `#oidc_result=<base64url(JSON)>` 或 `#oidc_error=...`；
- SDK 导出 `OIDCCallbackPayload`，但明确不接管浏览器顶层回调。

Web 应用与 WeKnora MAY 跨 Origin。若浏览器直接进入 WeKnora callback，nonce Cookie 的跨站策略、回跳 Origin 和 fragment 中 token 都难以满足现有 BFF 信任边界。因此本规格采用 **BFF relay**：应用服务端捕获并加密保存上游 nonce；浏览器只持有独立的 OAuth transaction Cookie；IdP 回到应用 callback 后，应用在服务端转发给 WeKnora callback、拦截 302 fragment、建立既有 `app_auth_sessions`，再以干净 URL 返回首页。WeKnora token 永不进入浏览器 URL、脚本可读存储或响应体。

成功标准：仅当 WeKnora 报告 OIDC 已启用时，登录页展示对应 provider；完成或取消授权后回到本站；成功授权建立与密码登录完全相同的可信应用会话；失败、重放、过期、篡改和并发 callback 均不能建立会话或泄露 token。

## 2. 术语、信任边界与流程

- **OAuth 登录**：本产品 UI 名称；协议实现固定为 WeKnora 提供的 OIDC Authorization Code 流程。
- **OAuth transaction**：从发起登录到 callback 的短期、单次服务端记录，不是登录后的应用会话。
- **transaction token**：应用生成的至少 256-bit CSPRNG 不透明值；浏览器只持有原值，数据库只保存 SHA-256 摘要。
- **upstream state**：WeKnora 返回并写入 IdP 授权 URL 的签名 state；应用只保存其 SHA-256 摘要并在 callback 做恒定时间匹配。
- **upstream nonce**：WeKnora 通过 `weknora_oidc_nonce` Cookie 返回的 nonce；仅加密保存在应用数据库，绝不转发给浏览器。
- **APP_BASE_PATH**：应用的编译期部署路径（规范化为 `/` 或 `/<path>/`），默认 `/`；可选子路径部署示例为 `/web/`。
- **应用 callback**：`${APP_PUBLIC_ORIGIN}${APP_BASE_PATH}api/auth/oauth/callback`。它同时是传给 SDK 和 IdP 的精确 `redirect_uri`；`APP_PUBLIC_ORIGIN` 始终是无路径的纯 origin。
- **上游 callback**：`${WEKNORA_BASE_URL}/api/v1/auth/oidc/callback`。应用服务端向其转发 IdP query 与 nonce Cookie。

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as Web BFF
  participant W as WeKnora
  participant I as OIDC IdP
  B->>A: GET /api/auth/oauth/config
  A->>W: auth.getOIDCConfig()
  W-->>A: enabled + provider name
  B->>A: POST /api/auth/oauth/start
  A->>W: auth.getOIDCAuthorizationURL(app callback)
  W-->>A: authorization_url + state + Set-Cookie nonce
  A->>A: persist one-time transaction
  A-->>B: 303 IdP URL + HttpOnly transaction Cookie
  B->>I: authorization request
  I-->>B: 302 app callback?code&state
  B->>A: GET callback?code&state + transaction Cookie
  A->>A: atomically validate and consume transaction
  A->>W: GET upstream callback?code&state + nonce Cookie
  W-->>A: 302 /#oidc_result=base64url(payload)
  A->>W: auth.me() with returned token
  A->>A: create app_auth_sessions
  A-->>B: 303 / + HttpOnly app session; clear transaction Cookie
```

浏览器输入、IdP query、WeKnora JSON、WeKnora `Set-Cookie` 和 Location 均不可信，MUST 严格解析。仅 `auth.me().user.id` 是应用主体来源；callback payload 的 `tenant` 与 `is_new_user` 不具有本地授权意义。

## Functional Requirements — 功能需求

### 3.1 能力发现与登录 UI

- FR-1: 应用 MUST 提供同源 `GET /api/auth/oauth/config`，通过 SDK `auth.getOIDCConfig()` 返回 OAuth 是否启用及 provider 展示名。
- FR-2: 登录页 MUST 仅在 config `enabled = true` 时展示 OAuth 按钮；按钮文案 MUST 为“使用 {providerDisplayName} 登录”，展示名为空时 MUST 回退为“统一认证”。
- FR-3: config 请求失败或返回无效数据时，密码登录 MUST 保持可用；UI MUST NOT 猜测 OAuth 已启用或展示不可用入口。
- FR-4: OAuth 按钮 MUST 使用顶层 HTML form `POST /api/auth/oauth/start`，不得用 popup、iframe 或客户端直连 WeKnora。
- FR-5: 授权失败回到首页时，UI MUST 只根据本规格定义的稳定错误码展示本地文案，并立即使用 `history.replaceState` 移除 `oauth_error` query；MUST NOT 展示 IdP/WeKnora 原始错误描述。

FR-2 与 FR-5 以顶层（非 iframe）上下文为前提：Canvas 内嵌会话的签出态由 [`lti-handoff-design.md`](./lti-handoff-design.md) 的「签出态与独立入口的边界」接管，不渲染表单与 OAuth 入口，`oauth_error` 文案同样不展示（该入口在 iframe 内不可达），仅 `lti_error` 文案保留。

### 3.2 发起 OAuth transaction

- FR-6: `POST /api/auth/oauth/start` MUST 使用现有 `requireCsrf()` 规则验证请求 `Origin` 与 `APP_PUBLIC_ORIGIN` 完全一致；失败 MUST 返回 `403 CSRF_REJECTED`，且不得调用 WeKnora。
- FR-7: start MUST 固定使用 `${APP_PUBLIC_ORIGIN}${APP_BASE_PATH}api/auth/oauth/callback` 调用 SDK `auth.getOIDCAuthorizationURL(redirectUri)`；请求不得接受客户端提供的 `redirect_uri`、return URL、provider 或 state。
- FR-8: 应用 MUST 通过 SDK client 的自定义 Fetch transport 捕获该次响应的 `weknora_oidc_nonce` Set-Cookie；MUST NOT 把上游 Set-Cookie 原样转发给浏览器。
- FR-9: start MUST 验证 SDK 响应包含非空 `authorization_url`、非空 `state` 和唯一的非空 nonce Cookie；授权地址 MUST 是绝对 `https:` URL，非生产环境 MAY 接受 `http:`，且 URL 中 `state` MUST 与 SDK 响应 `state` 完全一致。
- FR-10: start MUST 生成至少 256-bit CSPRNG transaction token，并在单个数据库事务中保存 token 摘要、state 摘要、加密 nonce、创建时间和 10 分钟过期时间。
- FR-11: 只有 transaction 持久化成功后，start 才能返回 `303 See Other` 到 SDK 提供的授权地址，并设置 OAuth transaction HttpOnly Cookie；任一前置步骤失败 MUST NOT 重定向到 IdP。
- FR-12: transaction Cookie 在生产 MUST 命名为 `__Host-sjtu_oauth_tx` 并设置 `Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`，不得设置 `Domain`；本地 HTTP 开发 MAY 使用 `sjtu_oauth_tx`，其余属性不变但省略 `Secure`。

### 3.3 Callback relay 与应用会话

- FR-13: `GET /api/auth/oauth/callback` MUST 要求合法 transaction Cookie 和非空 `state`；callback 是 IdP 跨站顶层导航，MUST NOT 要求 `Origin` 请求头。
- FR-14: callback MUST 用 transaction token 摘要读取记录，确认未消费且未过期，并恒定时间比较 callback state 摘要；验证失败 MUST NOT 请求上游 callback或建立应用会话。
- FR-15: callback MUST 通过条件更新原子设置 `consumed_at`；并发或重放请求中最多一个 callback 能消费 transaction。transaction 一经消费，无论后续成功或失败都 MUST NOT 恢复为可用。
- FR-16: 若 IdP 返回 `error`，callback MUST 在验证并消费 transaction 后映射为本地稳定错误码，不向 WeKnora 转发，也不得展示或记录 `error_description`。
- FR-17: 成功授权 callback MUST 只向固定的 WeKnora 上游 callback 发送 `code` 与原始 `state`，并将解密后的 nonce 仅作为 `Cookie: weknora_oidc_nonce=...` 发送；MUST 使用 `redirect: "manual"`，不得自动跟随上游重定向。
- FR-18: 应用 MUST 只接受上游 callback 的单个 302/303 Location；Location MUST 为相对于 `WEKNORA_BASE_URL` 的同源 URL，且 fragment MUST 恰有一个 `oidc_result` 或 `oidc_error` 判别字段。`oidc_error` MAY 伴随一个 `oidc_error_description`，但应用必须丢弃描述；跨 Origin Location、非重定向响应、重复判别字段、同时存在 result/error、其他字段或无效 fragment MUST 视为 provider 错误。
- FR-19: `oidc_result` MUST 按 base64url 解码并严格验证为 `OIDCCallbackPayload`：`success === true`、`token` 与 `refresh_token` 均为非空字符串；`is_new_user` 若存在 MUST 为 boolean，缺失 MUST 规范化为 `false`。未知字段 MAY 忽略。payload、fragment 和 token MUST NOT 写入日志。
- FR-20: 获得 token 后，应用 MUST 使用该 token pair 创建临时 `TokenProvider`，调用 `auth.me()`，并以 `auth.me().user.id` 作为主体；不得信任 callback payload、state、query 或 JWT 解码所得用户字段。
- FR-21: `auth.me()` 成功且主体形状有效后，应用 MUST 复用密码登录的 Workspace directory 构建与 `createAppSession()` 路径，建立相同 `app_auth_sessions` 记录和应用会话 Cookie。
- FR-22: OAuth 成功 MUST 返回 `303 See Other` 到精确的 `${APP_PUBLIC_ORIGIN}${APP_BASE_PATH}`，同时设置应用会话 Cookie并清除 transaction Cookie；响应体和 Location MUST NOT 包含 access token、refresh token、user ID、provider payload 或授权 code。
- FR-23: callback 任一失败路径 MUST 清除 transaction Cookie，不建立应用会话，并 303 到 `${APP_PUBLIC_ORIGIN}${APP_BASE_PATH}?oauth_error=<allowlisted-code>`；首页读取并移除 query 后的地址 MUST 为 `${APP_BASE_PATH}`。
- FR-24: `oidc_error`、IdP error、无效 transaction、上游不可用、无效 callback payload 和 `auth.me()` 失败 MUST 分别映射到本规格的稳定错误码；应用 MUST NOT 把原始 provider 错误、堆栈或 query 反射给浏览器。
- FR-25: 过期或已消费 transaction 记录 MUST 可由显式清理操作删除；请求路径 MAY 顺带批量删除过期记录，但 MUST NOT 对每次请求执行无索引全表扫描。

## Non-Functional Requirements — 非功能需求

- **NFR-SEC-1（token 隔离）：** WeKnora access token、refresh token、OIDC nonce 和完整 transaction token MUST NOT 出现在浏览器 URL、HTML、JSON、JavaScript 可读 Cookie、`localStorage`、`sessionStorage`、日志或遥测中。
- **NFR-SEC-2（机密存储）：** nonce MUST 使用现有 `APP_SESSION_ENCRYPTION_KEY` 的 AES-256-GCM 版本化封装加密；数据库只保存 transaction token 与 state 的 SHA-256 摘要。解密失败 MUST fail closed。
- **NFR-SEC-3（重放防护）：** transaction token MUST 至少含 256 bit CSPRNG 熵；transaction MUST 10 分钟过期且只能原子消费一次。
- **NFR-SEC-4（重定向约束）：** 客户端不得控制任何 redirect URI。应用对浏览器只允许重定向到 SDK 返回且通过 FR-9 校验的 IdP URL，以及固定的 `${APP_PUBLIC_ORIGIN}${APP_BASE_PATH}` 错误或成功页面。
- **NFR-SEC-5（Cookie）：** 应用会话继续满足 session 规格的 `__Host-sjtu_session`、`Secure`、`HttpOnly`、`Path=/` 要求，生产 `SameSite=None`（含 `Partitioned`）、开发 `SameSite=Lax`；OAuth transaction Cookie MUST 满足 FR-12。
- **NFR-SEC-6（最小披露）：** provider 展示名 MUST 作为纯文本渲染；长度上限为 80 个 Unicode code point。超长或非字符串值 MUST 回退为“统一认证”。
- **NFR-REL-1（故障隔离）：** OAuth config、start 或 callback 故障 MUST NOT 影响密码登录、既有应用会话解析或业务 API。
- **NFR-REL-2（超时）：** config、授权 URL、callback relay 和 `auth.me()` 的每个上游网络请求 MUST 使用 SDK/应用既有不超过 30 秒的超时且不得自动重试 callback code exchange。
- **NFR-PERF-1（查询）：** transaction callback lookup MUST 使用唯一 token hash 索引；清理 MUST 使用 expiry 索引。一次 callback 的本地 transaction 读取与消费不得依赖表行数。
- **NFR-A11Y-1（可访问性）：** OAuth 登录按钮 MUST 可通过键盘提交；授权发起中 MUST 禁止重复提交并通过 `aria-busy` 或等价状态告知用户。
- **NFR-COMP-1（兼容性）：** 邮箱密码 login/session/logout API 与当前应用会话数据模型 MUST 保持兼容；OAuth 最终创建的应用会话不得引入第二套 principal 或授权路径。
- **NFR-OBS-1（可观测性）：** 应用 MAY 记录 transaction 记录 ID、阶段、稳定错误码和最终应用会话记录 ID；MUST NOT 记录完整 token/state hash、nonce、code、callback query、Location fragment 或 provider body。

## API Contracts — API 契约

所有 JSON 响应沿用现有 `ApiSuccess<T>` / `ApiError` envelope。重定向端点不返回 JSON 成功体。

```ts
interface OAuthConfig {
  enabled: boolean;
  providerDisplayName: string; // sanitized; disabled 时仍可为空字符串
}

type OAuthErrorCode =
  | "oauth_cancelled"
  | "oauth_invalid_state"
  | "oauth_expired"
  | "oauth_provider_unavailable"
  | "oauth_invalid_response"
  | "oauth_login_failed";
```

### 5.1 获取 OAuth 配置

```http
GET /api/auth/oauth/config
Accept: application/json
```

```http
200 OK
Content-Type: application/json
```

```json
{
  "success": true,
  "data": {
    "enabled": true,
    "providerDisplayName": "WeKnora SSO"
  }
}
```

主要错误：`502 AUTH_PROVIDER_ERROR`（WeKnora 不可达或响应无效）。该错误只影响 OAuth 入口发现。

### 5.2 发起授权

```http
POST /api/auth/oauth/start
Origin: https://app.example.edu
Content-Length: 0
```

请求不接受 body 参数。成功：

```http
303 See Other
Location: https://idp.example.edu/authorize?...
Set-Cookie: __Host-sjtu_oauth_tx=<opaque>; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax
Cache-Control: no-store
```

主要错误：

| HTTP | 错误码 | 场景 |
| --- | --- | --- |
| `403` | `CSRF_REJECTED` | Origin 缺失或不匹配 |
| `403` | `OAUTH_DISABLED` | WeKnora OIDC 未启用 |
| `502` | `AUTH_PROVIDER_ERROR` | 授权 URL、state 或 nonce 响应无效/上游失败 |
| `503` | `AUTH_STORAGE_ERROR` | transaction 无法原子持久化 |

错误响应为 JSON `ApiError`，MUST 设置 `Cache-Control: no-store`，不得设置 transaction Cookie 或 Location。

### 5.3 OAuth callback

以下 HTTP 示例使用可选的 `APP_BASE_PATH=/web/` 部署：

```http
GET /web/api/auth/oauth/callback?code=<opaque>&state=<opaque>
Cookie: __Host-sjtu_oauth_tx=<opaque>
```

成功：

```http
303 See Other
Location: https://app.example.edu/web/
Set-Cookie: __Host-sjtu_session=<opaque>; Path=/; Secure; HttpOnly; SameSite=None; Partitioned
Set-Cookie: __Host-sjtu_oauth_tx=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax
Cache-Control: no-store
Referrer-Policy: no-referrer
```

失败也返回 303，并只携带 allowlist 中的稳定码：

```http
303 See Other
Location: https://app.example.edu/web/?oauth_error=oauth_invalid_state
Set-Cookie: __Host-sjtu_oauth_tx=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax
Cache-Control: no-store
Referrer-Policy: no-referrer
```

映射规则：

| 输入/失败阶段 | `oauth_error` |
| --- | --- |
| IdP `error=access_denied` | `oauth_cancelled` |
| transaction Cookie/state 缺失、摘要不匹配、已消费 | `oauth_invalid_state` |
| transaction 已过期 | `oauth_expired` |
| WeKnora callback 超时或不可达 | `oauth_provider_unavailable` |
| 上游 Location、fragment、base64url 或 payload 无效 | `oauth_invalid_response` |
| 上游 `oidc_error`、`auth.me()` 失败或主体无效 | `oauth_login_failed` |

回调 query 中存在未知字段时 MUST 忽略；`code` 和 `error` 同时存在、`state` 重复、`code` 重复或字段值为空 MUST 作为 `oauth_invalid_response`，但仍须先满足 transaction 绑定校验才能消费或转发。

## Data Models — 数据模型

### 6.1 `app_oauth_transactions`

| 字段 | SQLite 类型 | 约束 |
| --- | --- | --- |
| `id` | `text` | UUID PK；仅用于日志关联 |
| `token_hash` | `text` | SHA-256 lowercase hex，NOT NULL UNIQUE |
| `state_hash` | `text` | SHA-256 lowercase hex，NOT NULL |
| `nonce_ciphertext` | `text` | AES-256-GCM 版本化密文，NOT NULL |
| `created_at` | `text` | ISO-8601 UTC，NOT NULL |
| `expires_at` | `text` | `created_at + 10 分钟`，NOT NULL |
| `consumed_at` | `text` | nullable；callback 原子消费时间 |

索引：

- `ux_app_oauth_transactions_token_hash(token_hash)`；
- `ix_app_oauth_transactions_expires_at(expires_at)`。

transaction 不保存授权 URL、code、原始 state、provider 错误、token 或用户信息。消费使用等价于以下条件的单条更新：

```sql
UPDATE app_oauth_transactions
SET consumed_at = :now
WHERE id = :id
  AND consumed_at IS NULL
  AND expires_at > :now;
```

只有 `changes = 1` 的请求可继续 relay。

### 6.2 复用 `app_auth_sessions`

OAuth 成功后不新增认证模型，继续写入既有字段：`user_id` 来自 `auth.me()`，token 使用现有 AES-GCM 加密，浏览器会话 token 只保存 SHA-256 摘要，期限仍为 7 天滚动空闲与 30 天绝对期限。会话写入 `auth_method = 'oauth'`，密码登录写 `'password'`，两者共用 `app_auth_sessions` 与同一 principal 和 logout 路径。

## Acceptance Criteria — 验收标准

### AC-1: 能力发现与渐进降级 (FR-1、FR-2、FR-3、NFR-REL-1、NFR-SEC-6)

Given：WeKnora OIDC 分别为启用、禁用、超时和返回超长展示名。When：未登录用户打开登录页。Then：仅启用且响应有效时展示纯文本 OAuth 按钮；展示名无效时用“统一认证”；禁用或请求失败时密码表单仍可提交且不展示 OAuth 入口。

### AC-2: 安全发起授权 (FR-4、FR-6、FR-7、FR-8、FR-9、FR-10、FR-11、FR-12、NFR-SEC-1、NFR-SEC-2、NFR-SEC-3、NFR-SEC-4、NFR-SEC-5)

Given：可信 Origin 且 WeKnora 返回合法授权 URL、state 和 nonce Cookie。When：用户提交 OAuth form。Then：应用保存只含摘要和加密 nonce 的 10 分钟 transaction，设置 HttpOnly transaction Cookie，并 303 到 IdP；浏览器响应、Cookie 和 Location 中没有 nonce 或 WeKnora token。

### AC-3: 拒绝伪造 start (FR-6、FR-7)

Given：缺少/伪造 Origin，或请求携带攻击者指定的 redirect URI/provider/state。When：请求 start。Then：Origin 不可信时在调用 WeKnora 前返回 `403 CSRF_REJECTED`；可信请求忽略所有客户端参数并只使用固定应用 callback。

### AC-4: 成功 callback 建立统一会话 (FR-13、FR-14、FR-15、FR-16、FR-17、FR-18、FR-19、FR-20、FR-21、FR-22、NFR-COMP-1)

Given：未过期、未消费且 cookie/state 匹配的 transaction，以及有效 IdP code。When：浏览器进入应用 callback。Then：应用原子消费 transaction，携带存储 nonce relay 一次，严格解码 `OIDCCallbackPayload`，调用 `auth.me()`，创建既有 `app_auth_sessions`，303 到 `${APP_BASE_PATH}`；之后 `GET /api/auth/session` 返回同一用户和 Workspace 目录。

### AC-5: token 不进入浏览器 (FR-17、FR-18、FR-19、FR-20、FR-21、FR-22、FR-23、NFR-SEC-1、NFR-OBS-1)

Given：成功和失败 callback 各一次。When：callback 已完成并检查其响应 Location、headers、body、完成后的浏览器地址、Web Storage、可读 Cookie及应用日志。Then：不存在 access token、refresh token、nonce、payload 或 fragment；授权 code 仅存在于 IdP 发往应用 callback 的一次入站 query，不进入后续 Location、页面、存储或日志；浏览器最终只获得不透明 transaction/session Cookie与 allowlisted 错误码。

### AC-6: state、Cookie 与期限绑定 (FR-13、FR-14、FR-15、FR-23、NFR-SEC-3)

Given：分别缺少 Cookie、篡改 state、使用另一浏览器 transaction、超过 10 分钟或已消费的 callback。When：请求 callback。Then：均不调用 WeKnora、不建立应用会话、清 Cookie，并分别返回 `oauth_invalid_state` 或 `oauth_expired`。

### AC-7: callback 单次消费 (FR-15、NFR-SEC-3、NFR-PERF-1)

Given：同一 transaction 的 20 个并发 callback。When：它们同时提交相同 code/state。Then：数据库最多一个条件更新成功、WeKnora callback 最多收到一次 relay、最多创建一个应用会话，其余请求返回 `oauth_invalid_state`。

### AC-8: 严格拦截上游重定向 (FR-17、FR-18、FR-19、FR-24)

Given：WeKnora callback 分别返回正常 result、跨 Origin Location、自动重定向链、无 fragment、同时含 result/error、无效 base64url 和字段缺失 payload。When：应用处理响应。Then：仅正常 result 可进入 `auth.me()`；其他情况均不跟随 Location、不建立会话并返回 `oauth_invalid_response`。

### AC-9: 主体只来自 `auth.me()` (FR-19、FR-20、FR-21)

Given：callback payload token 有效，但 payload/tenant/query 声称不同用户，或 `auth.me()` user 缺失。When：处理 callback。Then：仅 `auth.me().user.id` 可成为主体；主体无效时不创建应用会话并返回 `oauth_login_failed`。

### AC-10: 取消与 provider 故障 (FR-16、FR-23、FR-24、NFR-REL-1、NFR-REL-2)

Given：用户取消、provider 返回错误、WeKnora 超时或 token exchange 失败。When：callback 完成。Then：transaction 被消费并清 Cookie，只返回对应 allowlisted 错误码；原始错误描述不出现在 UI/日志；密码登录和既有会话仍可用。

### AC-11: 错误 URL 清理与可访问性 (FR-5、NFR-A11Y-1)

Given：首页带合法 `oauth_error`。When：AuthGate 加载。Then：页面显示对应本地错误文案、立即把地址替换为 `/`；OAuth 按钮可用键盘触发且提交期间不可重复触发。

### AC-12: transaction 清理 (FR-25、NFR-PERF-1)

Given：大量已过期、已消费和有效 transaction。When：执行清理。Then：删除已过期记录且不删除有效未消费记录；查询计划使用 expiry 索引，callback lookup 使用唯一 token hash 索引。

## Edge Cases — 边界情况

- EC-1: config 返回 `enabled: true` 但展示名缺失：使用“统一认证”，不阻止授权。
- EC-2: 授权 URL 响应没有 nonce、出现多个同名 nonce Cookie、nonce 为空或 Set-Cookie 无法解析：start 返回 `502 AUTH_PROVIDER_ERROR`，不创建 transaction。
- EC-3: SDK `state` 与授权 URL 的 `state` 不一致，或 URL 使用非 HTTP(S)/生产 HTTP：拒绝重定向。
- EC-4: transaction 已持久化但响应发送前客户端断开：记录保持有效至到期；未持 transaction Cookie 的请求无法消费，后续由清理删除。
- EC-5: 用户连续点击两次并成功发起：后一次 Cookie 覆盖前一次；只有与当前 Cookie 对应的 transaction 可完成，前一次最终过期清理。
- EC-6: IdP 返回 `error` 但无 state：不得消费任意 transaction，返回 `oauth_invalid_state` 并清 Cookie。
- EC-7: callback 有合法 state/Cookie 但缺少 code 且无 error：消费 transaction，返回 `oauth_invalid_response`。
- EC-8: nonce 解密失败或 encryption key 错误：fail closed，消费 transaction，返回 `oauth_login_failed`，不得发送空 nonce。
- EC-9: WeKnora 回调返回 `oidc_error` 与描述：只映射为 `oauth_login_failed`，不反射描述。
- EC-10: callback payload token 可用但 refresh token 缺失：不建立应用会话，不尝试降级为 access-token-only 会话。
- EC-11: `auth.me()` 成功但 Workspace 列表为空：只要 user ID 合法，仍可按既有 session 契约建立应用会话；Workspace UI 按现有 tenant-required/空目录行为处理。
- EC-12: callback 成功时浏览器已有应用会话：新应用会话 Cookie 覆盖当前浏览器 Cookie；不得把旧 token 混入新主体。旧会话生命周期沿用现有登录行为，不在本规格额外全局撤销。
- EC-13: 首页收到未知或重复 `oauth_error`：只显示通用“统一认证登录失败”，不反射 query，并清理 URL。
- EC-14: transaction 清理与 callback 消费并发：未到期记录不能被清理；到期边界以数据库条件更新时的同一 UTC `now` 判定，最多一个操作获胜。

## 9. 测试与验证矩阵

实现必须至少包含：

1. transaction service 单元测试：token/state hash、nonce 加解密、10 分钟期限、原子单次消费、并发和清理；
2. config/start route 集成测试：enabled/disabled、Origin、固定 redirect URI、Set-Cookie 捕获、授权 URL 校验和 provider 错误；
3. callback route 集成测试：手动 redirect、nonce relay、Location allowlist、payload 解码、`auth.me()` 主体验证、应用会话建立及每个稳定错误映射；
4. 20 并发 callback 测试：最多一次 relay和一次应用会话创建；
5. AuthGate 测试：能力发现降级、按钮键盘/form 行为、重复提交防护、错误 allowlist 和 URL 清理；
6. 数据库迁移测试：表字段、唯一索引、expiry 索引及旧 `app_auth_sessions` 不变；
7. 浏览器 smoke test：真实 IdP 授权成功、取消、刷新后会话恢复、登出；浏览器网络与存储中无 WeKnora token；
8. 质量验证：相关 Vitest、`pnpm typecheck`、`just fix` 和 `just verify`。

## 10. 迁移、发布与回滚

1. 新增 `app_oauth_transactions` migration；不得修改既有 `app_auth_sessions` 数据。
2. 先部署 migration 与服务端 config/start/callback，再部署 AuthGate OAuth 入口；config 为 disabled 时入口自然隐藏。
3. WeKnora 的 OIDC provider redirect URI MUST 配置为 `${APP_PUBLIC_ORIGIN}${APP_BASE_PATH}api/auth/oauth/callback`（使用 `/web/` 子路径时即 `https://<站点域名>/web/api/auth/oauth/callback`），并与应用传入 SDK 的值逐字一致。
4. 发布前 MUST 确认 `APP_PUBLIC_ORIGIN` 与 `WEKNORA_BASE_URL` 均为规范化绝对 Origin，生产使用 HTTPS，`APP_SESSION_ENCRYPTION_KEY` 已配置。
5. WeKnora 侧的 `FRONTEND_BASE_URL` MUST 显式设置为与 `WEKNORA_BASE_URL` 完全相同的公开前缀（含子路径，例如 `https://<站点域名>/weknora`）；MUST NOT 留空，也 MUST NOT 只写 origin。WeKnora 用该值拼装回跳地址并做全等校验：
   - OIDC 回调 Location：`FRONTEND_BASE_URL` + `/`
   - Canvas OAuth 回调：`FRONTEND_BASE_URL` + `/api/v1/datasource/oauth/callback`
   - 邀请注册链接：`FRONTEND_BASE_URL` + `/register?token=...`
   - 留空或丢失前缀时 OIDC 仍可成功（Location 退化为 `/`，仍满足 FR-18 的同源判定），但 Canvas 授权与邀请链接会因路径不匹配静默失败；FR-18 只比较 Origin，发现不了这类前缀错误
   - 该变量属于 WeKnora 部署配置，应用无法在运行时校验，因此只能作为发布前置检查项
6. 回滚应用时 MAY 隐藏 OAuth 入口并移除 OAuth routes；过期 transaction 可保留至清理或删除。不得删除/转换由 OAuth 已建立的 `app_auth_sessions`，因为其结构与密码登录会话相同。

## Out of Scope — 非目标

- OS-1: 不实现通用 OAuth provider 插件、provider 选择器、同时配置多个 IdP；底层协议固定为 WeKnora OIDC。
- OS-2: 不修改 WeKnora 的 OIDC discovery、code exchange、用户自动创建或账号匹配策略；这些由 WeKnora 负责。
- OS-3: 不在浏览器解析 `oidc_result`，不把 token 放入 fragment/query 后再由前端换应用会话。
- OS-4: 不实现 popup/iframe 静默登录、PKCE、refresh token rotation 新策略、OIDC 单点登出或 IdP 全局登出。
- OS-5: 不改变密码登录、注册、找回密码、MFA 或现有注销语义。
- OS-6: 不根据 `is_new_user` 增加 onboarding UI；字段缺失按 `false` 处理，完成 runtime validation 后忽略。
- OS-7: 不允许客户端指定登录完成后的任意 return URL；成功和失败均固定回到应用根路径。

## 12. Definition of Done

只有同时满足以下条件，本功能才可标记完成：

- FR-1 至 FR-25、全部 NFR 均有实现证据；
- AC-1 至 AC-12 和 EC-1 至 EC-14 均有自动化测试或明确可重复的浏览器验证；
- WeKnora token、nonce 和 callback payload 未出现在浏览器可见面或日志；授权 code 仅存在于 IdP callback 入站 URL，未进入后续 Location、页面、存储或日志；
- 密码登录、OAuth 登录最终使用同一 `app_auth_sessions`、principal、Workspace membership 和 logout 路径；
- migration、相关测试、typecheck、`just verify` 和真实浏览器 OAuth 流程通过；
- 本规格已由维护者批准；实现必须完整满足上述契约。
