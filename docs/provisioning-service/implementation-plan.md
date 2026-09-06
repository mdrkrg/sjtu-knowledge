# Provisioning Portal Canvas-only 实现方案

## 1. 目标

`apps/provisioning-web` 使用单一 Canvas OAuth，不再使用独立 jAccount 登录：

- Canvas OAuth 同时确认 Portal 身份并取得课程访问凭证；
- Canvas `/api/v1/users/self/profile.id` 是 Portal session 的身份键；
- Canvas profile `primary_email` 作为管理员 allowlist、`tokens`、`grants`、`course_teachers`、consent 的稳定键（Portal 授权侧）；WeKnora 账号与成员键为学工号合成邮箱（见 [2.1](#21-两种身份键各自职责固定)）；
- 管理员由本地 Canvas profile email allowlist 判定，Canvas 中可见课程不影响 Portal 管理权限；
- 未确认课程的 OAuth token 仅在 Authorization Session 中加密暂存 10 分钟，不写正式 `tokens`；
- 已有正式 credential 时继续复用；普通登录不替换可用 credential；
- 不保留 jAccount 路由、配置、依赖、兼容入口或旧迁移路径。

数据库基线直接定义最终 Canvas-only schema，不支持旧 jAccount/email-admin schema 的升级兼容。

## 2. 已确认领域规则

### 2.1 两种身份键，各自职责固定

| 数据 | 身份键 | 用途 |
|---|---|---|
| Portal session | Canvas user ID | 登录身份、请求主体 |
| 管理员 allowlist | 规范化 `primary_email` | Portal 治理权限 |
| 管理审计主体 | Canvas user ID + 操作时 email 快照 | 稳定归属与人工可读性 |
| Canvas credential | 规范化 `primary_email` | 与现有 daemon/core token 模型一致 |
| grant / course teacher / consent | 规范化 `primary_email` | 课程授权（Portal 侧判定） |
| WeKnora 账号与成员资格 | 学工号 `sis_user_id`（合成邮箱 `<sis>@users.lti.invalid`，username = sis） | LTI 身份权威，学生与教师同路径 |

部署假设：一个 Canvas user ID 在正常运行期间绑定稳定的 `primary_email`。若 callback 后同一 user ID 返回新 email，当前 session 使用新 email，并按新 email 视为新的教师身份；旧 email 下的授权和 credential 不自动迁移。教师 email 变更仅影响 Portal 授权身份（视为新教师、授权重走），不影响其 LTI WeKnora 账号（键为学工号）。

### 2.2 OAuth 与 credential 生命周期

1. 每次登录均创建一次性 Authorization Session：随机 state、仅存 state hash、10 分钟 TTL、原子消费、固定 callback。
2. callback 换取 Canvas token，调用 `/api/v1/users/self/profile` 取得 `id`、`primary_email`、`name`。
3. callback 创建 Portal session；session 保存 Canvas user ID、规范化 email 和显示名称。
4. callback 将本次 token 加密暂存在对应 Authorization Session，最多 10 分钟。管理员和普通用户规则一致。
5. 若该 email 已有可用正式 credential，课程读取直接复用正式 credential；本次登录 token 不替换它。
6. 若没有正式 credential，首次课程确认在同一事务中：
   - 将暂存 token 写入正式 `tokens`；
   - 写 grant、course teacher 和逐课 consent；
   - 清空 Authorization Session 的临时 token并标记完成。
7. 若正式 credential 调用 Canvas 返回 401，则允许在当前 10 分钟 Authorization Session 内使用本次 token完成请求，并在课程确认事务中替换失效 credential，避免再次 OAuth。
8. 首次授权事务失败时不产生部分正式状态；临时 token 保留至 TTL，允许重试。
9. 一次 Authorization Session 只允许成功确认一门 intended course；新增课程复用正式 credential，不要求新的 token。OAuth 往返后恢复该课程的确认 Dialog，但不自动创建 consent。
10. 登出只撤销当前 Portal session并清空该 session 关联的未完成临时 token；正式 credential 与 daemon 同步不受影响。

### 2.3 角色与路由

- 首页只有“使用 Canvas 登录”入口。
- callback 后普通用户进入 `/courses`；管理员可进入管理后台或教师课程中心。
- 管理员和教师不是互斥角色；普通用户无权进入管理接口。
- 管理权限只由 Canvas profile email allowlist 决定，不读取 Canvas account role，也不从课程可见性推导。
- 新增管理员输入 Canvas profile email；允许在目标用户首次登录前预授权。
- 管理员列表展示规范化 email，不建立本地用户目录。

## 3. 数据库 clean cutover

直接重写 `packages/provisioning-core/drizzle/0001_portal.sql` 及对应 Drizzle schema；开发阶段不兼容已经应用旧基线的数据库，测试和本地数据库必须删除后从空库重建。

### 3.1 `portal_sessions`

最终字段：

- `id uuid primary key`
- `token_hash text not null unique`
- `canvas_user_id text not null`
- `email text not null`
- `display_name text not null`
- `expires_at timestamptz not null`
- `created_at timestamptz not null default now()`

增加 `canvas_user_id` 索引。允许同一 Canvas 用户在多个浏览器保有独立 session。

### 3.2 `portal_oauth_transactions`

去掉 OAuth 前置身份绑定：删除必填的 `session_id` 和 callback 前的 `email` 语义。最终至少包含：

- `id uuid primary key`
- `state_hash text not null unique`
- `expires_at timestamptz not null`
- `consumed_at timestamptz null`
- callback 后写入的 `session_id uuid null`
- `canvas_user_id text null`
- `email text null`
- `encrypted_access_token text null`
- `encrypted_refresh_token text null`
- `access_token_expires_at timestamptz null`
- `authorized_at timestamptz null`
- `completed_at timestamptz null`
- `created_at timestamptz not null default now()`

不保存明文 token。课程确认成功或登出时清空两个 encrypted token；过期记录的 token 必须由清理路径清空或删除。

### 3.3 `portal_admin_allowlist`

- 以 `email text primary key` 保存规范化 Canvas profile email；
- 保留 `enabled`、`created_at`、`updated_at`；
- 不要求目标用户已有 Portal session 或 profile 记录；
- 环境引导变量为 `OPS_EMAIL_WHITELIST`，解析并规范化逗号分隔的 email。

### 3.4 `portal_audit_events`

- `actor_canvas_user_id text not null` 是稳定主体；
- `actor_email text not null` 是操作时 session 中的快照；
- 其余 action、target、时间和脱敏 metadata 语义不变；
- 管理员 add/remove 的 target ID 使用规范化 email。

### 3.5 保持不变的数据模型

以下表继续以 email 作为教师键，不迁移 daemon/core：

- `tokens.teacher_email`
- `grants.primary_teacher_email`
- `course_teachers.teacher_email`
- `portal_consents(teacher_email, course_id)`

`primary_teacher_sis_user_id` 不在本次身份清理范围内；删除它应另有独立领域理由，不能搭便车。

## 4. 实施阶段

### Phase A：重塑 Canvas OAuth 登录 seam

目标文件：

- `apps/provisioning-web/src/server/auth/oauth.ts`
- `apps/provisioning-web/src/server/canvas/client.ts`
- `apps/provisioning-web/src/routes/api/auth/canvas/start.ts`
- `apps/provisioning-web/src/routes/api/auth/canvas/callback.ts`
- `apps/provisioning-web/src/server/auth/session.ts`

步骤：

1. `createCanvasAuthorization()` 不再要求 Portal identity；它只创建 state transaction并返回 Canvas authorize URL。
2. `consumeCanvasAuthorization()` 保持一次性、未过期、原子消费；callback 失败不可重放同一 state。
3. profile schema 增加 `name`，显示名优先使用 `name`，缺失时回退规范化 email。
4. callback 顺序固定为：consume state → exchange code → fetch profile → 创建 Portal session → 加密暂存 token → role-based redirect。
5. session identity 增加 `canvasUserId`；所有 session 调用者迁移。
6. callback 和错误响应设置 `Cache-Control: no-store`；token、code、state 不进入日志或响应体。

验收：未登录用户可直接从 Canvas start 完成一次 OAuth 并获得 Portal session；callback 重放、过期 state、缺失 profile 字段均失败且不创建 session。

### Phase B：credential 选择与单课程确认

目标文件由统一课程中心规格确定，覆盖 `/courses` 聚合查询、单课程授权 route、credential 选择服务和授权事务 store；旧 `/api/authorize/*` 路径在 clean cutover 后移除或仅保留必要重定向。
实现一个窄的 credential 选择模块，调用方只需请求“为当前 session 获取课程授权 credential”：

1. 先按 session email 查正式 `tokens`。
2. 有正式 credential时优先使用它。
3. 没有正式 credential时，严格按当前 session ID + Canvas user ID + email 查未完成、未过期的 Authorization Session 临时 token。
4. 正式 credential 请求返回 401 时，才回退当前临时 token；非 401 错误不得当作 credential 失效。
5. 课程中心将当前 token 可见且含 active teacher enrollment、非 completed/deleted 的课程与当前教师本地授权/供给课程合并。
6. 单课程确认 route 在数据库事务内锁定并重新验证 Authorization Session、credential 来源和课程状态。
7. 首次正式 credential、目标 grant/course teacher、逐课 consent、临时 token 清空必须在同一个数据库事务中提交；事务接口必须由 store 暴露，路由不得拼接跨模块半事务。
8. 已有可用 credential 时新增课程复用原记录，不以登录 token 覆盖；重复授权返回幂等结果，不覆盖 daemon-owned mapping。
9. 只有当前请求已观察到正式 credential 返回 401，并在同一确认请求中用临时 token 成功重新读取和校验目标课程，才允许事务替换正式 credential。课程列表请求不得仅凭一次 401 提前持久化替换。

验收：零课程确认不产生 `tokens`；首次确认只产生一条 email-keyed token；后续授权复用该行；普通重复登录不旋转正式 token；401 修复不要求第二次 OAuth；任一写入失败不留下半完成 grant/consent/token。

### Phase C：管理员 Canvas profile email cutover

目标文件：

- `apps/provisioning-web/src/server/auth/admin.ts`
- `apps/provisioning-web/src/server/db/portal-repositories.ts`
- `apps/provisioning-web/src/routes/api/admin/admins.ts`
- `apps/provisioning-web/src/routes/admin/**/*.tsx`

步骤：

1. `requireAdmin()` 使用 `identity.email` 判权。
2. bootstrap 从 `OPS_EMAIL_WHITELIST` 读取并规范化 email。
3. 管理员 GET/POST/DELETE 的输入输出使用 `email`；继续禁止删除最后一名 enabled 管理员。
4. 审计写 actor Canvas user ID 和 session email 快照。
5. 首页和 callback 使用统一登录入口；后台保留进入教师 `/courses` 课程中心的导航。

验收：预先配置但从未登录的 Canvas profile email 首次登录即成为管理员；email 不在 allowlist 的用户不可进入管理接口；管理员仍可授权课程。

### Phase D：jAccount 完整删除

删除：

- `apps/provisioning-web/src/routes/api/auth/jaccount/start.ts`
- `apps/provisioning-web/src/routes/api/auth/jaccount/callback.ts`
- `apps/provisioning-web/src/server/auth/jaccount.ts`
- 仅服务于这些模块的测试和 cookie 逻辑

同步清理：

- 从 `apps/provisioning-web/package.json` 删除 `jose`；运行 pnpm 更新 lockfile，但不得误删其他 workspace 对 `jose` 的传递依赖；
- 从 `.env.example`、compose 配置和部署文档删除 `JACCOUNT_CLIENT_ID`、`JACCOUNT_CLIENT_SECRET`、`JACCOUNT_EMAIL_DOMAIN`、`JACCOUNT_ISSUER`；
- 删除 `/api/auth/jaccount/*` 链接、`jaccount_state` cookie 和“双重登录”文案；
- 不提供 redirect、alias、deprecated config 或兼容 handler。

验收：Portal 源码、直接依赖和配置中不存在 jAccount 登录路径；唯一登录入口是 Canvas OAuth。

### Phase E：基线迁移与文档同步

1. 重写 `0001_portal.sql`，同步 `apps/provisioning-web/src/server/db/schema.ts`。
2. 更新迁移快照/元数据，使空 PostgreSQL 可一次迁移到最终 schema；不提供旧 Portal 基线的前向升级 migration。
3. 同步更新：
   - `docs/provisioning-service/provisioning-portal-spec.md`
   - `docs/provisioning-service/api-reference.md`
   - `docs/provisioning-service/db-schema.md`
   - `docs/adr/0001-independent-provisioning-portal.md`
   - `apps/provisioning-web/.env.example`
   - compose 与部署配置说明
4. 文档统一使用领域词汇：Portal Identity、Teacher Identity Profile、Authorization Session、Canvas Credential、Provisioning Administrator Allowlist。
5. 删除“jAccount-derived email 管理员”“Canvas profile 必须匹配 jAccount email”“两次 OAuth”等旧约束。

## 5. 测试契约

只添加能防止可观察回归的测试：

### OAuth/session

- start 无 Portal session 也能创建 state transaction；
- state 只能消费一次且 10 分钟后失效；
- callback 用 profile ID/email/name 创建 session；
- session cookie 保持 opaque、HttpOnly、SameSite=Lax，生产环境 Secure；
- callback 按 Canvas profile email 分流管理员与普通用户；
- 多浏览器 session 相互独立；
- 登出只撤销当前 session，并清空其未完成临时 token。

### credential

- 登录后未确认课程，正式 `tokens` 不新增；
- 无正式 credential 时课程列表使用当前临时 token；
- 有正式 credential时优先复用，重复登录不替换；
- 正式 credential 401 时可使用当前临时 token；非 401 不回退；
- 首次确认原子写 token + grant + teacher + consent并清空临时 token；
- 确认失败可在 TTL 内重试；成功 transaction 不可再次确认；
- session ID、Canvas user ID 或 email 任一不匹配均不可消费临时 token。

### admin

- `OPS_EMAIL_WHITELIST` 幂等引导并规范化 email；
- 判权只看 Canvas profile email；
- 可预授权从未登录的 email；
- 不能删除最后一名管理员；
- 审计包含 actor Canvas user ID 与 email 快照，不含 token。

### schema

- 空库迁移产生最终列、主键和索引；
- 旧 email-based admin/session schema 不作为支持输入；
- core/daemon 的 email-keyed grant/token repository 契约保持通过。

## 6. 验证顺序

每阶段完成后运行最窄测试；全部完成后从仓库根目录执行：

```sh
just fix
pnpm typecheck
pnpm test
just verify
```

还必须进行一次真实 Portal smoke test：

1. 从空 PostgreSQL 执行迁移；
2. 浏览器打开首页，确认只有 Canvas 登录入口；
3. 完成 Canvas OAuth，观察普通用户进入课程选择页；
4. 未确认课程前确认 `tokens` 无记录；
5. 确认一门课程后观察单条 credential、grant、course teacher、consent 原子出现；
6. 再次登录并授权另一门课程，确认正式 credential 未被普通登录旋转；
7. 用 `OPS_EMAIL_WHITELIST` 中账号登录，确认进入管理后台且管理接口可用；
8. 登出后确认 session 失效、正式 credential 与后台同步状态仍保留。

## 7. 明确非目标

- 不增加 Portal 用户管理或 profile 目录；
- 不修改 daemon/core 的 email 教师键；
- 不自动迁移 Canvas user ID 对应 email 变化前的授权；
- 不支持多个 Canvas Instance；
- 不增加 Canvas account role 到 Portal role 的映射；
- 不增加 jAccount 兼容入口；
- 不增加 Portal → daemon HTTP/RPC；共享 PostgreSQL 仍是既定 seam；
- 不借本次迁移删除 `primary_teacher_sis_user_id` 或重做现有供给状态机。

## 8. 完成定义

以下条件全部满足才算迁移完成：

- 用户从首页到 Portal session 只经历一次 Canvas OAuth；
- 管理员按 Canvas profile email 判权，教师与 credential 继续按同一 profile email 关联；
- 未确认课程不产生正式 credential；已有 credential 被复用而非登录时替换；
- 首次授权和失效 credential 修复满足事务与重试约束；
- jAccount 代码、配置、依赖、页面文案和规范引用全部删除；
- 空库基线迁移、行为测试、typecheck、生产构建及真实浏览器流程全部通过。
