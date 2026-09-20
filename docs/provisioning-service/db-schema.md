# 供给服务数据库结构

PostgreSQL，schema 由 `packages/provisioning-core` 定义（drizzle-orm + drizzle-kit），门户与 daemon 共用。时间统一存 `timestamptz`。

## grants — 课程授权与供给映射

| 列 | 类型 | 说明 |
|---|---|---|
| `course_id` | bigint | 主键，Canvas 课程 id |
| `primary_teacher_email` | text | 主教师邮箱（Portal 授权与凭证键；非 WeKnora 账号键） |
| `primary_teacher_sis_user_id` | text | 主教师学工号（教师 WeKnora 账号键：合成邮箱 `<sis>@users.lti.invalid`） |
| `status` | text | `pending` / `active` / `error` / `reauthorize` / `archived` / `deleting` / `delete_error` / `purged` |
| `tenant_id` | text | WeKnora 租户 id（供给成功后回填） |
| `kb_id` | text | WeKnora 知识库 id |
| `ds_id` | text | WeKnora 数据源 id |
| `lti_context_id` | text | Canvas LTI context id（唯一索引；daemon 回填，web handoff 只读消费作课程路由键） |
| `last_sync_error` | text | daemon 回写的同步 / 凭证异常原因（管理端展示用） |
| `term_id` | text | Canvas 学期 id（管理端展示元数据） |
| `term_name` | text | Canvas 学期名（管理端展示元数据） |
| `created_at` / `updated_at` | timestamptz | 默认当前时间；`updated_at` 由应用层维护 |

索引：`status`（开通任务轮询）、`primary_teacher_email`（重授权扇出）。

保留策略：`grants` 行永不清除——它是 WeKnora 资源（tenant/kb/ds）映射账本，删除即丢失资源回收与 `archived → active` 人工恢复的路径；archived 课程的主教师凭证：WeKnora 侧副本在归档收敛时即被清除（pause 后 `DELETE /datasource/:id/credentials/credentials`），本地 vault 副本由 tokens 保留策略负责回收。终态语义区分两类归档：结课归档（`archived`，`last_sync_error` 记录原因）保留 WeKnora 资源、可人工恢复；删除收敛（`purged`，`last_sync_error` 为空）已物理清除 WeKnora 资源，不可恢复，仅作对账账本。人工 `archived → active` 恢复后，数据源仍处 paused 且凭证已被清除：需人工 resume 并等待教师 token 下次刷新回写凭证，或直接触发一次同步请求（`convergeSyncRequests` 会回写凭证并 resume），否则课程表面恢复而内容同步保持停摆。

## course_teachers — 课程教师成员关系（多教师）

| 列 | 类型 | 说明 |
|---|---|---|
| `course_id` | bigint | 联合主键 |
| `teacher_email` | text | 联合主键 |
| `role` | text | `primary`（主教师）/ `admin`（补充管理员） |
| `status` | text | `pending` / `active`（pending = 待 daemon 加成员） |
| `updated_at` | timestamptz | |

索引：`(course_id, status)`（pending 消费扫描）。主教师行与 `grants.primary_teacher_email` 对应，换主教师由运维人工调整（更新角色与 grants 主教师、凭证回写 WeKnora）。

## tokens — 教师凭证（vault）

| 列 | 类型 | 说明 |
|---|---|---|
| `teacher_email` | text | 主键，与 grants 的主教师对应 |
| `encrypted_access_token` | text | AES-GCM 加密信封（`v1.nonce.ciphertext.tag`） |
| `encrypted_refresh_token` | text | 同上 |
| `expires_at` | timestamptz | access token 到期（仅供参考，刷新策略以 401 为准） |
| `last_refreshed_at` | timestamptz | 最近一次刷新时间 |

约束：凭证只由门户写入（授权回调），daemon 为唯一刷新者，每次刷新后回写 WeKnora `PUT /datasource/:id/credentials`。

保留策略：教师名下全部课程归档且最后一次课程事件（grants/course_teachers 的 `updated_at`）距今超过 `TOKEN_RETENTION_DAYS`（默认 90）后，由 daemon `retention-cleanup` 删除该教师凭证；任一非 archived/purged 课程或近期课程事件都保留。

## enrollments — 名单快照

| 列 | 类型 | 说明 |
|---|---|---|
| `course_id` | bigint | 联合主键 |
| `student_sis_user_id` | text | 学工号，联合主键，身份键（WeKnora 账号邮箱 `<sis>@users.lti.invalid`；无学工号的用户不可入列，known-gaps "无学工号的用户不入列、不建号、不授成员资格"） |
| `student_email` | text | 邮箱，可空展示列（非身份键，不发给 WeKnora） |
| `weknora_user_id` | text | WeKnora 用户 id，加成员时从响应写入（移除成员用；运维对照留痕） |
| `status` | text | `active` / `left` |
| `updated_at` | timestamptz | |

刷新策略：每 6h 拉取后按学工号 diff 收敛——新增置 `active` 并以合成邮箱 `<sis>@users.lti.invalid`（username = 学工号）加成员（写入 `weknora_user_id`），消失置 `left` 并移除成员（按存储的 user_id 删除；缺失时先 `GET /tenants/:id/members` 按合成邮箱补映射）。远端学生行存在但均无学工号时视为数据质量故障而非名单真相，本轮不移除（防全量误撤销）。

保留策略：`left` 行保留 `ENROLLMENT_LEFT_RETENTION_DAYS`（默认 365）天后由 daemon `retention-cleanup` 删除（以 `updated_at` 为起点，即退课时刻）；`active` 行永不清除。

## roster_sync_log — 名单刷新与健康检查日志

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | bigserial | 主键 |
| `course_id` | bigint | |
| `status` | text | `success` / `partial` / `failed` |
| `error` | text | 原因（401、404、课程取消等，管理端展示用） |
| `run_at` | timestamptz | |

索引：`course_id`、`run_at`。

保留策略：`run_at` 距今超过 `ROSTER_LOG_RETENTION_DAYS`（默认 90）后由 daemon `retention-cleanup` 删除，与异常页展示需求一致（异常页只展示保留期内日志）。

## dlq — 失败重试队列

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | bigserial | 主键 |
| `course_id` | bigint | |
| `operation` | text | 供给步骤名（如 `create_tenant`、`create_datasource`） |
| `payload` | jsonb | 操作参数（重放用） |
| `error` | text | 最近失败原因 |
| `retries` | int | 已重试次数（默认 0，指数退避） |
| `next_retry_at` | timestamptz | 下次回放时间 |
| `created_at` | timestamptz | |

索引：`next_retry_at`（回放扫描）、`course_id`。

不可重放条目（未知操作、payload 缺参）由 daemon 标记 `unreplayable: <原因>` 并 park：`next_retry_at` 一次性推到约一年后，届时空放一次仍失败则再次 park；`retries` 达到上限的条目同样被 park（标记 `retry cap reached: <原错误>`），不再每轮 claim 后跳过。

保留策略：

- `created_at` 距今超过 `DLQ_RETENTION_DAYS`（默认 365）后由 daemon `retention-cleanup` 删除，是条目年龄的硬上限；parked / 达到重试上限的条目同样受限。
- 处置窗口以条目创建时间为起点，最长为保留期。
- park 固定推后 `next_retry_at` 365 天：保留期不大于 365 天时，条目在 resurface 前被清除；保留期大于 365 天时，条目会先 resurface 并被再次 park（marker 不叠加）。

## Portal 身份与授权表

- `portal_sessions`：opaque session，保存 Canvas user ID、当前 profile email/name 与 7 天到期时间；同一 Canvas user ID 可有多个独立 session。
- `portal_oauth_transactions`：一次性 state transaction。callback 后加密暂存 Canvas token 最多 10 分钟，并严格绑定 session ID、Canvas user ID 与 email；课程确认或登出后清空临时 token。
- `portal_consents`：以 `(teacher_email, course_id)` 记录逐课 consent。
- `portal_admin_allowlist`：以规范化 Canvas profile email 为主键；管理员权限不依赖 Canvas account role 或课程可见性。
- `portal_audit_events`：以 `actor_canvas_user_id` 记录稳定主体，并保存操作时 `actor_email` 快照；不记录 token、DLQ payload 或学生 PII。

## 设计原则

- 映射表即幂等依据：查无记录才创建，记录存在则校验修复；
- run-once 子命令消费任务时用 `FOR UPDATE SKIP LOCKED` 声明行：同一时刻的并发 claim 互斥，锁窗口之外的重复消费交由管线幂等步骤收敛；
- WeKnora 侧副作用操作失败后可从 `dlq.payload` 重放。
