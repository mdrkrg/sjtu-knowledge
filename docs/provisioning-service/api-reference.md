# 供给服务 API 参考

本文件收录供给服务涉及的两个外部系统端点与全部配置项，供实现时直接引用。

## 1. Canvas（身份与主数据源）

Provisioning Portal 的登录唯一来自 Portal 自建 LTI 1.3 launch（`/api/lti/*`）；Canvas OAuth 收敛为凭证采集（callback 不再建立常规 Portal 会话，只把换到的凭证绑定到请求携带的 LTI 会话，仅请求完全无会话 cookie 时建立顶层（非分区）会话作为 Safari/Firefox 第一方逃逸，见 [ADR 0009](../adr/0009-oauth-credential-collection-only.md)）。OAuth callback 用 access token 调用 `GET /api/v1/users/self/profile`；`id` 是 Portal session 的身份键，`primary_email` 是管理员 allowlist、daemon-compatible 教师与 credential 键（Portal 授权侧），`name` 用于显示；WeKnora 建号/成员键与 Portal 键分离——为学工号合成邮箱 `<sis_user_id>@users.lti.invalid`（username ≡ 学工号），学生与教师同路径。

已核实事实（源码）：

- confidential client **不轮换 refresh token**（刷新响应亦不含 `refresh_token` 字段）；
- dev key 移除 scope 会自动吊销已发 token（生产环境经 delayed job 异步执行）；
- `require_scopes` 开启时授权链接必须带 scope；
- **同一 token 是 Portal、daemon 与 WeKnora Canvas 连接器共用的教师凭证**（Portal 授权后写入 `tokens` 表，daemon 读取用于课程详情与名单，并经 `put_credentials` 推给 WeKnora；WeKnora 推送时同步用 `GET /api/v1/users/self` 校验，同步时读取课程文件夹/文件树），故授权链接的 scope 必须是三方读取的并集；
- `require_scopes` 开启且 dev key 未开 `allow_includes` 时，Canvas 将 `include[]` 过滤到仅 `uuid`（`ALLOWED_SCOPE_INCLUDES`），`lti_context_id`/`sis_user_id`/`email`/`term` 会被静默剥离，因此 key 必须开启 allow includes；
  - 该开关无配置文件/环境变量入口：改 dev key 行（runner `DeveloperKey#update!(allow_includes: true)`）或 `PUT /api/v1/developer_keys/:id`，改完即时生效、无需重启或教师重新授权；
  - 2024-12 之前的版本 UI 复选框还需 SiteAdmin 隐藏 flag `developer_key_support_includes` 才显示。
- token 响应含 `user` 对象，`expires_in` 仅在 dev key 开启自动过期时返回；
- 授权码存 Redis 10 分钟、一次性；
- `state` 仅原样回显，一次性 state 校验由 Portal 承担。

| 端点 | 用途 |
|---|---|
| Canvas OAuth 授权 / token 端点（`/login/oauth2/auth`、`/login/oauth2/token`，以部署实例为准） | 教师授权码流程；回调后得 access/refresh token，加密入库 |
| `GET /api/v1/users/self/profile` | OAuth callback 后确认 Canvas user ID、profile email 和显示名称；`sis_user_id` 仅在该调用者满足 Canvas 的账号级判定（`user_json_is_admin?` → 根账号的 `manage_students`/`read_sis`/`view_user_logins`，或账号成员身份）时返回——**普通教师（仅有 TeacherEnrollment、无账号成员身份）拿不到该字段**（`lib/api/v1/user_profile.rb`），consent 捕获写入 `grants.active_sync_teacher_sis_user_id` 时应按可能为空处理；**可读但无 SIS pseudonym 时返回 `null` 而非缺键**（如账号管理员），读取端将 `null` 归一为空 |
| `GET /courses?enrollment_state=active&include[]=term` | 教师本人当前 Canvas 课程列表（Teacher Course Center 的 Canvas 侧来源，教师 token 仅见本人课程）；**`enrollments` 无需 include 即随课程返回**（`CourseJson#to_hash` 无条件写入），Portal 借此做 `type === "teacher"` 过滤 |
| `GET /courses/:id?include[]=term` | 单课程详情（健康检查：404 或 `workflow_state` 为 `completed`/`deleted` → 归档；`unpublished`/`claimed` 为**临时待发布态，不归档**——供给、同步与名单保持 active，发布后自动接续） |
| `GET /courses/:id/enrollments?type[]=TeacherEnrollment&include[]=email&include[]=sis_user_id` | 教师列表（注意参数为 `type[]`，`enrollment_type[]` 仅 POST 创建用；教师学工号取自**嵌套 `user.sis_user_id`**，作教师 WeKnora 账号合成邮箱键；可见性由**课程级 `read_sis`** 决定——`read_sis` 的 `true_for` 含 `TeacherEnrollment`，教师默认可见，实例可覆写；健康检查：不再含主教师即触发换主教师 / 重授权，判定仍按 email） |
| `GET /courses/:id/enrollments?include[]=email&include[]=sis_user_id` | 选课名单（名单刷新，每 6h；**默认 10 条/页、上限 100**，需处理分页；学工号取自**嵌套 `user.sis_user_id`**，为身份键，可见性由课程级 `read_sis` 决定，缺失即 fail-closed 不入列（known-gaps "无学工号的用户不入列、不建号、不授成员资格"）；`include[]=email` 拉取邮箱仅作展示列、非必填，需 `read_email_addresses` 权限） |
| `GET /api/v1/users/self` | WeKnora `put_credentials` 时对推送凭据的同步校验（`internal/datasource/connector/canvas` 的 `Ping`）；scope 不足时按 `failed to update credentials: invalid credentials: {"errors":[{"message":"Insufficient scopes on access token."}]}` 失败，供给的 `put_credentials` 步骤随之入 DLQ |
| `GET /api/v1/courses/:id/folders/root`、`GET /api/v1/folders/:id`、`GET /api/v1/folders/:id/folders`、`GET /api/v1/folders/:id/files`、`GET /api/v1/files/:id` | WeKnora 的内容同步：取课程根目录（以 `root` 作为 folder id），再逐层列目录/文件；均用推送过去的教师 token 调用，scope 缺失时同步失败 |

> `sis_course_id` 是 Canvas 课程的基础属性，仅在调用方有课程级 `read_sis` / `manage_sis` 时返回。Portal 授权时写入 `grants.sis_course_id`；daemon 在 `GET /courses/:id` 时回填，缺失不清空已捕获值。

> 学工号字段落点：enrollment 记录上存在两个 `sis_user_id`。
> **嵌套 `user.sis_user_id`** 由 `user_json` 的 admin 分支在课程上下文中填充，教师调用者必得，
> 与 SIS 导入无关——这是 daemon 读取的字段，**不要改成顶层**。
> 该字段可读但用户无 SIS pseudonym 时为 `null`（非缺键），daemon 将 `null`/空串一律视为缺失并 fail-closed。
> **顶层 `record.sis_user_id`** 由 `SisPseudonym.for(..., type: :trusted)` 在 *enrollment* 上解析，
> 但解析链会回落到 `SisPseudonym#find_in_home_account`（取根账号下任意带学工号的伪身份），
> 因此**不依赖选课是否由 SIS 导入**；两者取值取决于该用户是否存在带学工号的根账号伪身份。
> `include[]=sis_user_id` 本身不是可见性开关（Canvas 官方文档亦未列出该 include）；
> 真正的判定是课程级 `read_sis`，因此**教师 token 缺失学工号时应先查实例的 `read_sis` 覆写**。

文件同步由 WeKnora 数据源承担，daemon 不直接拉取文件：

- daemon 只经 `put_credentials` 注入凭据，WeKnora 的凭据校验与目录/文件读取都用同一份教师 token，因此 scope 并集必须包含上表全部读端点；
- 文件下载用文件对象返回的 URL：2022-12-21 等旧版返回 web 路径 `/files/:id/download` + verifier（不经 scope 校验），新版返回 API 路径并由 `url:GET|/api/v1/files/:id` 的编译规则覆盖 `/download`、`/preview`；
- 刷新策略：调用返回 401 → refresh → 重试一次 → 仍失败置 `reauthorize` 并回写失败原因。

### 1.1 Canvas 管理侧（bootstrap 夹具工具，admin token）

| 端点 | 说明 |
|---|---|
| `GET /users/sis_user_id:<id>` / `GET /courses/sis_course_id:<code>` | 按 SIS id 查找（幂等复用键）；404 即不存在，按 `pseudonym.sis_user_id` / 课程 `sis_source_id` 解析 |
| `POST /accounts/:id/users` | 建用户：`user{name, skip_registration}` + `pseudonym{unique_id, sis_user_id, password?}` + `communication_channel{type: email, address, skip_confirmation}`。**SIS id 只在 `pseudonym[sis_user_id]`、邮箱只在 `communication_channel`**（`user[sis_user_id]` / `user[email]` 被强参数静默丢弃）；`skip_registration` + `skip_confirmation`（需 `manage_students`）使账号直接注册、邮箱渠道 active |
| `POST /accounts/:id/courses` | 建课程：`course{name, course_code, sis_course_id, enrollment_term_id?}`；`sis_course_id` 需 `manage_sis`（无权限时静默丢弃）；`enrollment_term_id` 不存在 → 404 `The specified resource does not exist.`；**API 建课默认 unpublished，须再发布** |
| `PUT /accounts/:id/courses` | 发布课程：`{event: "offer", course_ids: [<id>]}`（本实例不支持在课程 update 上写 `workflow_state`，只能走 batch offer；bootstrap 建课/复用后必调，不发布则 daemon 可用性健康检查会归档课程） |
| `POST /courses/:id/enrollments` | 选课：`enrollment{user_id, type: TeacherEnrollment/StudentEnrollment, enrollment_state: active}`；同 section 同类型 active 重复提交幂等复用（200 不报错），跨 section 可重复选课 |
| `GET /accounts/:id/terms?workflow_state[]=all` | term 列表（含已删除；`sis_term_id` 字段需 SIS 权限；响应 `{enrollment_terms: [...]}`） |
| `POST /accounts/:id/terms` | 建 term：`enrollment_term{name, sis_term_id?, start_at?, end_at?}`；`sis_term_id` 需 `manage_sis` 且唯一（重复 → 400），term 创建需 root account 管理权限；无 sis 前缀查找路由，幂等靠列表匹配 `sis_term_id` / `name` |

## 2. WeKnora（控制面）

- 控制面调用一律用平台 API Key；能力集、创建与轮换见下节
- 租户定位靠 `X-Tenant-ID` 头（平台 Key 必带，缺省 409；例外：`POST /api/v1/tenants` 与 `/system/admin/*` 不需携带）
- 平台成员角色有 `owner` / `admin` / `contributor` / `viewer` 四种，本方案只赋 `admin` / `viewer`（API Key 赋 `owner` 会被拒 403）

### 平台 API Key 创建与轮换

`WEKNORA_PLATFORM_API_KEY` 是 **daemon 服务端控制面凭证**，它提供供给阶段预建账号与配置数据源等能力。

| capability | 用途 |
|---|---|
| `system_tenants_manage` | 跨空间查找、创建和删除课程工作空间 |
| `system_users_manage` | 调用系统用户创建接口，预建教师与学生账号 |
| `manage_members` | 查询、添加和移除课程成员 |
| `manage_kbs` | 创建和删除课程知识库 |
| `manage_datasources` | 管理数据源、凭证、暂停 / 恢复、同步及日志 |
| `retrieve` | 按 `external_id` 查找知识库；`manage_kbs` 不替代该读取权限 |

创建入口只有两个：**WeKnora 系统管理员用户**在**平台 API Key**页面勾选上述六项，或以该管理员的 JWT 调用下列接口：

```sh
curl "${WEKNORA_BASE_URL%/}/api/v1/system/admin/api-keys" \
  -H "Authorization: Bearer $SYSTEM_ADMIN_JWT" \
  -H "Content-Type: application/json" \
  --data '{
    "name": "sjtu-knowledge-provisioning",
    "capabilities": [
      "system_tenants_manage",
      "system_users_manage",
      "manage_members",
      "manage_kbs",
      "manage_datasources",
      "retrieve"
    ]
  }'
```

创建契约与保存：

- `name` 必须非空，`capabilities` 列出 API key 所需的能力
- 密钥由 WeKnora 后端生成（`sk-` 开头），成功返回 201，完整密钥只在 **`data.token`** 出现一次
- 可选 `expires_at_unix` 为未来的 Unix 秒时间戳，省略则不设有效期。设置后须在到期前轮换
- 保存到 `apps/provisioning-daemon/.env` 的 `WEKNORA_PLATFORM_API_KEY`，部署时注入 daemon 服务端环境变量。SDK 用 `X-API-Key` 发送，工作空间作用域调用另带 `X-Tenant-ID`

平台 Key 没有权限更新接口，补权限和轮换步骤相同：

1. 建新 Key
2. 更新部署配置并重建 / 重启所有使用它的服务
3. 验证供给成功
4. 用系统管理员 JWT 调用 `DELETE /api/v1/system/admin/api-keys/:key_id` 撤销旧 Key

`GET /knowledge-bases` 返回 403 `Forbidden: API key scope does not allow this operation` 时，应急可由运维直接补齐：

```sql
UPDATE tenant_api_keys
SET capabilities = '["system_tenants_manage", "system_users_manage", "manage_kbs", "manage_datasources", "manage_members", "retrieve"]'
WHERE id = ...;
```

### 3.1 租户与成员

- `POST /api/v1/tenants`：建租户（不带 `X-Tenant-ID`），body `{external_id, name, description}`。
  `name` 采用教学班名称，缺失时依次回退到课程代码、`Canvas 课程 <courseId>`；上限 80 个 UTF-16 单元，超长时以省略号截断且保持 Unicode 码点完整。
  `description` 写 SIS 课程 ID / Canvas 课程 id / 课程代码 / 学期。daemon 在创建工作区时写入名称；复用已有映射或按 `external_id` 找回工作区时保留其当前名称。
- `GET /api/v1/tenants/search?external_id=...`：平台 key 精确查一个租户；命中返回含一项的 `items`，未命中返回 404。不使用 `keyword` 搜索。
- `POST /tenants/:id/members` `{email, role}`：加成员，用户须已存在；响应含用户 id，写入 `enrollments.weknora_user_id`
- `GET /tenants/:id/members`：成员列表（`weknora_user_id` 缺失按合成邮箱补映射）；默认 20 条/页、上限 100，须翻页
- `DELETE /tenants/:id/members/:user_id`：移除成员（退课）

### 3.2 知识库与数据源

- `POST /api/v1/knowledge-bases`：建知识库，body `{external_id, name, description, embedding_model_id, summary_model_id}`。
  `name` 为 `<教学班名称>`；`description` 为 `SIS 课程 ID <sis> · Canvas 课程 #<id> · 课程代码 <code> · 学期 <term>`（缺失段省略）；模型 ID 来自 daemon 配置。
- `GET /api/v1/knowledge-bases/by-external-id?external_id=...`：在当前租户内查一个知识库。
- `DELETE /api/v1/knowledge-bases/:id`：删知识库；WeKnora 同步停止其下数据源（移除 cron 计划、取消 in-flight 同步、软删数据源）并异步清理向量/文件；对不存在的知识库返回错误（daemon 网关将 404 归一为成功以支持删除重试）
- `DELETE /api/v1/workspaces/:id`：删租户；**仅删除租户行与成员表，不级联知识库/数据源/凭据**（源码 `tenantRepository.DeleteTenant` 证实）
- `POST /api/v1/datasource`：建数据源，传 `external_id`、`type: "canvas"`、`name`（与知识库采用同一教学班名称，WeKnora 也用作自动知识标签）、`knowledge_base_id`、`config.resource_ids: ["course:<id>"]`、`sync_mode: "incremental"`、六字段 `sync_schedule`（每六小时）和 `sync_deletions: true`。
- `GET /api/v1/datasource/by-external-id?kb_id=...&external_id=...`：在当前租户、指定知识库内查一个数据源。
- `PUT /datasource/:id/credentials`：注入 / 刷新后回写教师凭证，全量替换，明文（daemon 回写前解 vault 信封）
- `DELETE /datasource/:id/credentials/credentials`：清空数据源凭证副本（子路径 `field` 固定为 `credentials`），幂等，无请求体，响应 204；结课归档时用于抹除教师 Canvas 凭证副本
- `POST /datasource/:id/sync`：触发同步（响应为裸 SyncLog 对象）；`POST /datasource/:id/pause` / `resume`：暂停 / 恢复
- `GET /datasource/:id`：详情（`latest_sync_log` 仅列表接口填充）
- `GET /datasource/:id/logs`：同步日志，裸 SyncLog 数组；错误字段 `error_message`，成功写空字符串，按 `started_at` 倒序

> 注：清理知识空间的删除顺序应为**先删知识库、再删租户**：先删知识库才能停掉数据源同步与 admin 凭证副本；顺序颠倒会留下仍在按 cron 同步的孤儿数据源。

### 3.3 系统用户预建

- `POST /api/v1/system/admin/users/create`：预建用户（教师 / 学生），加成员前置步骤；需 `system_users_manage`，不要求 `X-Tenant-ID`；LTI 供给统一约定 `email = <sis_user_id>@users.lti.invalid`、`username = sis_user_id`
- body：`username` + `email` 必填，`password` 可选——省略或 null 则自动生成随机密码仅一次性返回（`generated_password`），显式传值（含空串）走策略校验，弱密码 400
- 幂等：**仅当 email 与 username 都命中同一现有用户 → 200**（`idempotent=true`）；**仅其一冲突 → 409**（不返回用户、不记审计）
- username/email 服务端 trim + 日志脱敏；`tenantless` 模式不建个人空间
- 响应裸对象 `{user: {id, ...}, generated_password?}`，id 取 `user.id`；`EnsureUser` 视任意 2xx 为成功，409 入 DLQ

### 3.4 SDK 扩展点（`@sjtu-knowledge/weknora-sdk`，均已实现）

- `system` 模块：`POST /api/v1/system/admin/users/create`（相对路径走 `/api/v1` 前缀）；
- `tenants` 模块：create、`search({keyword, tenantId, page, pageSize})`（跨租户搜索，`http.data` 解包）；
- `data-sources` 模块：create、list、`putCredentials`、pause、resume、triggerSync、`listSyncLogs`；
- `knowledge-bases` 模块：create、list（租户内全量）；
- 租户作用域调用（成员、知识库、数据源）经 `client.withWorkspace(id)` 注入 `X-Tenant-ID` 头；平台 key 模式每个租户作用域调用都必须携带。
- 三个资源模块均提供 `getByExternalId`。daemon 仅在映射缺失时查：404 才创建，创建遇到 409 再用同一个键查一次，仍找不到就进 DLQ。不按名称、SIS 或描述认领资源。

### 3.5 WeKnora 部署侧前提（不属本项目配置，但预建用户方案依赖）

- `auth.default_tenant_mode = tenantless`：预建用户不产生个人空间；
- `registration_mode = invite_only`：关闭公开注册；
- OIDC `email_fallback_domain` 必须与 Canvas profile `primary_email` 使用的学校邮箱域一致。

## 3. 配置项（环境变量）

| 变量 | 说明 |
|---|---|
| `DATABASE_URL` | PostgreSQL 连接串（compose 本地部署） |
| `APP_PUBLIC_ORIGIN` | 门户公开 origin（不得含 `/provisioning` 等路径）；所有写请求的 `Origin` 头必须与其一致（缺失或不一致一律 403）。OAuth/LTI 公开 URL 由该 origin 与构建 base 组合 |
| `OPS_SESSION_ENCRYPTION_KEY` | 会话加密密钥（32 字节 base64） |
| `VAULT_ENCRYPTION_KEY` | 凭证加密密钥（可选，缺省回退 `OPS_SESSION_ENCRYPTION_KEY`） |
| `LOG_LEVEL` | 日志级别（debug / info / warn / error） |
| `CANVAS_BASE_URL` / `CANVAS_CLIENT_ID` / `CANVAS_CLIENT_SECRET` | Canvas dev key（测试 / 生产独立配置） |
| `CANVAS_OAUTH_SCOPES` | 授权链接请求的 scope，逗号分隔（Portal 与 daemon 共用；可选覆盖，默认读取三方消费者的并集：`url:GET\|/api/v1/users/:user_id/profile`、`url:GET\|/api/v1/users/:id`、`url:GET\|/api/v1/courses`、`url:GET\|/api/v1/courses/:id`、`url:GET\|/api/v1/courses/:course_id/enrollments`、`url:GET\|/api/v1/courses/:course_id/folders/:id`、`url:GET\|/api/v1/folders/:id`、`url:GET\|/api/v1/folders/:id/folders`、`url:GET\|/api/v1/folders/:id/files`、`url:GET\|/api/v1/files/:id`；dev key 的 scope 列表必须包含每个请求项） |
| `WEKNORA_BASE_URL` / `WEKNORA_PLATFORM_API_KEY` | WeKnora 控制面凭证 |
| `WEKNORA_KB_EMBEDDING_MODEL_ID` / `WEKNORA_KB_SUMMARY_MODEL_ID` | 新建课程 KB 时必填，不阻止 daemon 启动；缺失或为空时 `create_knowledge_base` 失败入 DLQ，补齐配置并重启后重放（已 park 须人工处置）；部署验收时确认模型存在、类型正确且可用，不修改已有 KB |
| `OPS_EMAIL_WHITELIST` | 管理端 Canvas profile email 白名单，逗号分隔 |
| `PROVISION_POLL_INTERVAL_MS` | 开通任务轮询间隔（默认 30s） |
| `ROSTER_SWEEP_INTERVAL_HOURS` | 名单刷新周期（默认 6） |
| `DLQ_REPLAY_INTERVAL_MS` | watch 内 DLQ 重放间隔（默认 5 分钟） |
| `DLQ_BASE_BACKOFF_MS` / `DLQ_MAX_RETRIES` | 重试退避基数（默认 5 分钟）与最大重试次数（默认 10）；重放由 daemon 负责（Portal 只读），达到上限后条目被 park（`next_retry_at` 推后固定 365 天；默认保留期下在 resurface 前被 `retention-cleanup` 清除，保留期调到 365 天以上时会先 resurface 再被 park）待人工处置（教师重新授权只刷新凭证并把 grant 置回 `pending`，不消耗也不消费 DLQ 预算） |
| `MANAGEMENT_MAX_ATTEMPTS` / `MANAGEMENT_BASE_BACKOFF_MS` / `MANAGEMENT_MAX_BACKOFF_MS` | 课程管理副作用（暂停 / 恢复同步 / 凭证推送 / 删除 / 撤销）在实体上的重试预算：次数（默认 8）、退避基数（默认 30s，指数增长）与退避上限（默认 30 分钟，第 7 次退避达到）；耗尽后写 `*_exhausted_at` 并停止自动重试 |
| `STORAGE` | daemon 存储后端：`postgres`（默认，配合 `DATABASE_URL`）或 `memory`（进程内，重启即失） |
| `CANVAS_OAUTH_REDIRECT_URI` | daemon 终端 `grant` 默认用 OOB；Portal 通常由 `APP_PUBLIC_ORIGIN` + 构建 base 推导回调，也兼容此显式覆盖。默认根路径为 `/api/auth/canvas/callback`，可选 `/provisioning/` base 下为 `/provisioning/api/auth/canvas/callback` |
| `CANVAS_ADMIN_TOKEN` | 仅 `bootstrap-canvas` 开发 fixture 工具使用 |
| `LOG_PRETTY` | daemon 终端美化日志（非 JSON），默认关闭 |
| `ENROLLMENT_LEFT_RETENTION_DAYS` | 退课（`status='left'`）名单行保留天数（默认 30） |
| `ROSTER_LOG_RETENTION_DAYS` | 名单刷新日志保留天数（默认 90） |
| `TOKEN_RETENTION_DAYS` | Canvas 凭证保留天数（默认 90） |
| `DLQ_RETENTION_DAYS` | DLQ 条目保留天数（默认 365） |
| `RETENTION_CLEANUP_INTERVAL_SECONDS` | daemon `retention-cleanup --loop` 的清理间隔（默认 86400） |
| `HEALTH_PORT` | daemon `watch` 与 `retention-cleanup --loop` 的健康探针端口（默认 8080，同一主机只运行其一） |
| `CANVAS_LTI_ISS` / `CANVAS_LTI_CLIENT_ID` / `CANVAS_LTI_STATE_SECRET` / `CANVAS_LTI_PRIVATE_KEY` | Portal 自建 LTI 工具四项，齐备才启用构建 base 内的 `api/lti/*`（否则 404） |
| `CANVAS_LTI_AUTH_URL` / `CANVAS_LTI_TOKEN_URL` / `CANVAS_LTI_JWKS_URL` / `CANVAS_LTI_FRAME_ANCESTORS` | Portal LTI 平台端点与 CSP `frame-ancestors` 覆盖项（可选，默认按 `CANVAS_LTI_ISS` 推导） |
