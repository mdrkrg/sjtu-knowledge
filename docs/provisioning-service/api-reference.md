# 供给服务 API 参考

本文件收录供给服务涉及的三个外部系统端点与全部配置项，供实现时直接引用。

## 1. jaccount（身份认证）

已确认事实：无自动发现端点、无用户信息接口、身份令牌能返回但**无签名校验**（仅解码）；身份键为 `sub`（账号名），邮箱手动拼接 `sub@JACCOUNT_EMAIL_DOMAIN`。

| 端点 | 说明 |
|---|---|
| `GET https://jaccount.sjtu.edu.cn/oauth2/authorize` | 参数：`response_type=code`、`scope=openid`、`client_id`、`redirect_uri`、`state`（可选，原样返回） |
| `POST https://jaccount.sjtu.edu.cn/oauth2/token` | 表单参数：`grant_type=authorization_code`、`code`、`redirect_uri`、`client_id`、`client_secret`；**也支持 Basic 认证（Authorization 头优先）** |
| `GET https://jaccount.sjtu.edu.cn/oauth2/logout` | 参数：`client_id`、`post_logout_redirect_uri`、`state`（可选） |

时限：授权码 1 分钟有效；access token 30 分钟；refresh token 与 access token 一一对应（门户不保存 jaccount 凭证，登录态由门户自管）。

token 响应结构：`access_token`（30 分钟）、`refresh_token`、`id_token`（身份令牌，仅解码不验签）、`token_type: Bearer`、`expires_in`。

身份令牌 claims（jose `decodeJwt` 解码）：

| claim | 含义 |
|---|---|
| `sub` | jAccount 账号名，邮箱本地部分 |
| `name` | 真实姓名 |
| `code` | 默认身份学工号 |
| `type` | 用户类型：`faculty`（教职工）、`external_teacher`（外聘教师）、`student`（学生）、`alumni`、`postphd` 等 |
| `aud` / `iss` / `exp` / `iat` / `nonce` | 标准字段 |

## 2. Canvas（主数据源）

已核实事实（源码）：confidential client **不轮换 refresh token**（刷新响应亦不含 `refresh_token` 字段）；dev key 移除 scope 会自动吊销已发 token（生产环境经 delayed job 异步执行）；`require_scopes` 开启时授权链接必须带 scope（缺失时 redirect 回 redirect_uri 带 `error=invalid_scope`）；token 响应含 `user` 对象，`expires_in` 仅在 dev key 开启自动过期时返回；授权码存 Redis 10 分钟、一次性；`state` 仅原样回显、服务端不校验（一次性 state 校验由门户承担）。

| 端点 | 用途 |
|---|---|
| Canvas OAuth 授权 / token 端点（`/login/oauth2/auth`、`/login/oauth2/token`，以部署实例为准） | 教师授权码流程；回调后得 access/refresh token，加密入库 |
| `GET /courses?enrollment_state=active&include[]=term` | 教师本人当前课程列表（授权页勾选来源，教师 token 仅见本人课程） |
| `GET /courses/:id?include[]=term` | 单课程详情（健康检查：404 或 `workflow_state` 为 `completed`/`deleted` → 归档；`unpublished`/`claimed` 为**临时待发布态，不归档**——供给、同步与名单保持 active，发布后自动接续） |
| `GET /courses/:id/enrollments?type[]=TeacherEnrollment&include[]=email` | 教师列表（注意参数为 `type[]`，`enrollment_type[]` 仅 POST 创建用；健康检查：不再含主教师即触发换主教师 / 重授权） |
| `GET /courses/:id/enrollments?include[]=email` | 选课名单（名单刷新，每 6h；**默认 10 条/页、上限 100**，需处理分页；邮箱需 `include[]=email` 且具备 `read_email_addresses` 权限，邮箱缺失时身份键降级为学工号，仍不可读则无法匹配） |

文件同步由 WeKnora 数据源承担，daemon 不直接拉取文件。刷新策略：调用返回 401 → refresh → 重试一次 → 仍失败置 `reauthorize` 并回写失败原因。

### 2.1 Canvas 管理侧（bootstrap 夹具工具，admin token）

| 端点 | 说明 |
|---|---|
| `GET /users/sis_user_id:<id>` / `GET /courses/sis_course_id:<code>` | 按 SIS id 查找（幂等复用键）；404 即不存在，按 `pseudonym.sis_user_id` / 课程 `sis_source_id` 解析 |
| `POST /accounts/:id/users` | 建用户：`user{name, skip_registration}` + `pseudonym{unique_id, sis_user_id, password?}` + `communication_channel{type: email, address, skip_confirmation}`。**SIS id 只在 `pseudonym[sis_user_id]`、邮箱只在 `communication_channel`**（`user[sis_user_id]` / `user[email]` 被强参数静默丢弃）；`skip_registration` + `skip_confirmation`（需 `manage_students`）使账号直接注册、邮箱渠道 active |
| `POST /accounts/:id/courses` | 建课程：`course{name, course_code, sis_course_id, enrollment_term_id?}`；`sis_course_id` 需 `manage_sis`（无权限时静默丢弃）；`enrollment_term_id` 不存在 → 404 `The specified resource does not exist.`；**API 建课默认 unpublished，须再发布** |
| `PUT /accounts/:id/courses` | 发布课程：`{event: "offer", course_ids: [<id>]}`（本实例不支持在课程 update 上写 `workflow_state`，只能走 batch offer；bootstrap 建课/复用后必调，不发布则 daemon 可用性健康检查会归档课程） |
| `POST /courses/:id/enrollments` | 选课：`enrollment{user_id, type: TeacherEnrollment/StudentEnrollment, enrollment_state: active}`；同 section 同类型 active 重复提交幂等复用（200 不报错），跨 section 可重复选课 |
| `GET /accounts/:id/terms?workflow_state[]=all` | term 列表（含已删除；`sis_term_id` 字段需 SIS 权限；响应 `{enrollment_terms: [...]}`） |
| `POST /accounts/:id/terms` | 建 term：`enrollment_term{name, sis_term_id?, start_at?, end_at?}`；`sis_term_id` 需 `manage_sis` 且唯一（重复 → 400），term 创建需 root account 管理权限；无 sis 前缀查找路由，幂等靠列表匹配 `sis_term_id` / `name` |

## 3. WeKnora（控制面）

平台 API Key 调用，能力集：`system_tenants_manage`、`system_users_manage`、`manage_kbs`、`manage_datasources`、`manage_members`；租户定位靠 `X-Tenant-ID` 头（平台 key 必带，缺省 409；例外：`POST /api/v1/tenants` 与 `/system/admin/*` 不需携带）；平台成员角色有 `owner` / `admin` / `contributor` / `viewer` 四种，本方案只赋 `admin` / `viewer`（API key 赋 `owner` 会被拒 403）。

### 3.1 租户与成员

- `POST /api/v1/tenants`：建租户（不要求 `X-Tenant-ID`）
- `POST /tenants/:id/members` `{email, role}`：加成员，用户须已存在；响应含用户 id，写入 `enrollments.weknora_user_id`
- `GET /tenants/:id/members`：成员列表（`weknora_user_id` 缺失按 email 补映射）；默认 20 条/页、上限 100，须翻页
- `DELETE /tenants/:id/members/:user_id`：移除成员（退课）

### 3.2 知识库与数据源

- `POST /api/v1/knowledge-bases`：建知识库（名称参数）
- `POST /api/v1/datasource`：建数据源，body `{type: canvas, name: "course-<id>", knowledge_base_id, config: {resource_ids: ["course:<id>"]}, sync_mode: "incremental", sync_schedule: "0 */6 * * *", sync_deletions: true}`
- `PUT /datasource/:id/credentials`：注入 / 刷新后回写教师凭证，全量替换，明文（daemon 回写前解 vault 信封）
- `POST /datasource/:id/sync`：触发同步（响应为裸 SyncLog 对象）；`POST /datasource/:id/pause` / `resume`：暂停 / 恢复
- `GET /datasource/:id`：详情（`latest_sync_log` 仅列表接口填充）
- `GET /datasource/:id/logs`：同步日志，裸 SyncLog 数组；错误字段 `error_message`，成功写空字符串，按 `started_at` 倒序

### 3.3 系统用户预建

- `POST /api/v1/system/admin/users/create`：预建用户（教师 / 学生），加成员前置步骤；需 `system_users_manage`，不要求 `X-Tenant-ID`
- body：`username` + `email` 必填，`password` 可选——省略或 null 则自动生成随机密码仅一次性返回（`generated_password`），显式传值（含空串）走策略校验，弱密码 400
- 幂等：**仅当 email 与 username 都命中同一现有用户 → 200**（`idempotent=true`）；**仅其一冲突 → 409**（不返回用户、不记审计）
- username/email 服务端 trim + 日志脱敏；`tenantless` 模式不建个人空间
- 响应裸对象 `{user: {id, ...}, generated_password?}`，id 取 `user.id`；`EnsureUser` 视任意 2xx 为成功，409 入 DLQ

### 3.4 SDK 扩展点（`@sjtu-knowledge/weknora-sdk`，均已实现）

- `system` 模块：`POST /api/v1/system/admin/users/create`（相对路径走 `/api/v1` 前缀）；
- `data-sources` 模块：create、`putCredentials`、pause、resume、triggerSync、`listSyncLogs`；
- 租户作用域调用（成员、知识库、数据源）经 `client.withWorkspace(id)` 注入 `X-Tenant-ID` 头；平台 key 模式每个租户作用域调用都必须携带。

### 3.5 WeKnora 部署侧前提（不属本项目配置，但预建用户方案依赖）

- `auth.default_tenant_mode = tenantless`：预建用户不产生个人空间；
- `registration_mode = invite_only`：关闭公开注册；
- OIDC `email_fallback_domain` = jaccount 邮箱域名：与学生端邮箱合成一致（与 `JACCOUNT_EMAIL_DOMAIN` 同值）。

## 4. 配置项（环境变量）

| 变量 | 说明 |
|---|---|
| `DATABASE_URL` | PostgreSQL 连接串（compose 本地部署） |
| `APP_PUBLIC_ORIGIN` | 门户公开源（CSRF 校验用） |
| `OPS_SESSION_ENCRYPTION_KEY` | 会话加密密钥（32 字节 base64） |
| `VAULT_ENCRYPTION_KEY` | 凭证加密密钥（可选，缺省回退 `OPS_SESSION_ENCRYPTION_KEY`） |
| `LOG_LEVEL` | 日志级别（debug / info / warn / error） |
| `JACCOUNT_CLIENT_ID` / `JACCOUNT_CLIENT_SECRET` | jaccount 成员站点凭证 |
| `JACCOUNT_EMAIL_DOMAIN` | 邮箱合成域名，必须与 WeKnora `email_fallback_domain` 一致 |
| `CANVAS_BASE_URL` / `CANVAS_CLIENT_ID` / `CANVAS_CLIENT_SECRET` | Canvas dev key（测试 / 生产独立配置） |
| `CANVAS_OAUTH_SCOPE` | 最小只读 scope（`require_scopes` 开启时必填，默认空） |
| `WEKNORA_BASE_URL` / `WEKNORA_PLATFORM_API_KEY` | WeKnora 控制面凭证 |
| `OPS_EMAIL_WHITELIST` | 管理端运维邮箱白名单 |
| `PROVISION_POLL_INTERVAL_MS` | 开通任务轮询间隔（默认 30s） |
| `ROSTER_SWEEP_INTERVAL_HOURS` | 名单刷新周期（默认 6） |
| `DLQ_BASE_BACKOFF_MS` / `DLQ_MAX_RETRIES` | 重试退避基数（默认 5 分钟）与最大重试次数（默认 10）；超过后保持 `error` 待人工处理 |
