# 供给服务数据库结构

PostgreSQL，schema 由 `packages/provisioning-core` 定义（drizzle-orm + drizzle-kit），门户与 daemon 共用。时间统一存 `timestamptz`。

> 术语：本文与 Portal 界面称「学工号」，即 Canvas `sis_user_id`（Portal API 字段 `sisId`，DB 列 `*_sis_user_id`，LTI claim `person_sourcedid` / `custom.sis_user_id`）。

## grants — 课程授权与供给映射

| 列 | 类型 | 说明 |
|---|---|---|
| `course_id` | bigint | 主键，Canvas 课程 id |
| `active_sync_teacher_email` | text | 当前 Active Sync Teacher 邮箱（Portal 授权与凭证键；非 WeKnora 账号键） |
| `active_sync_teacher_sis_user_id` | text | 该教师学工号（教师 WeKnora 账号键：合成邮箱 `<sis>@users.lti.invalid`）；consent 写入，缺失时由 sweep 从 Canvas 教师列表 null-only 回填 |
| `status` | text | `pending` / `active` / `error` / `reauthorize` / `archived` / `deleting` / `delete_error` / `purged` |
| `tenant_id` | text | WeKnora 租户 id（供给成功后回填） |
| `kb_id` | text | WeKnora 知识库 id |
| `ds_id` | text | WeKnora 数据源 id |
| `lti_context_id` | text | Canvas LTI context id（唯一索引；daemon 回填，web handoff 只读消费作课程路由键） |
| `course_name` / `course_code` | text | Canvas 课程元数据（默认空串）；`course_name` 是教学班名称，与 `course_code` / `term_name` 一起构成 daemon 创建 WeKnora 工作区与知识库的显示名与描述 |
| `sis_course_id` | text | Canvas SIS 课程 ID，可空、不唯一。授权时记录，daemon 用课程详情更新；仅用于显示与排查。 |
| `sync_paused_at` / `sync_pause_applied_at` / `sync_paused_by` / `sync_pause_reason` | timestamptz / timestamptz / text / text | 暂停期望态、已落地时间与发起人（见 course-management-spec） |
| `sync_requested_at` | timestamptz | 去重的同步需求（level-triggered；成功后清空） |
| `last_sync_error` | text | daemon 回写的最近失败原因（管理端展示用；每个 converge 操作另有自己的 `*_last_error`） |
| `sync_pause_*` / `sync_request_*` / `credential_push_*` / `delete_*` | int / timestamptz / text / timestamptz | 每个 converge 操作的独立重试预算：`attempts`（默认 0）、`next_retry_at`、`last_error`、`exhausted_at`（终态标志，非空即不再被 claim，待人工） |
| `term_id` | text | Canvas 学期 id（管理端展示元数据） |
| `term_name` | text | Canvas 学期名（管理端展示元数据；同时参与 daemon 生成的工作区/知识库描述） |
| `created_at` / `updated_at` | timestamptz | 默认当前时间；`updated_at` 由应用层维护 |

索引：`status`（开通任务轮询）、`active_sync_teacher_email`（重授权扇出）、`lti_context_id`（唯一）。

保留策略：`grants` 行永不清除——它是 WeKnora 资源（tenant/kb/ds）映射账本，删除即丢失资源回收与 `archived → active` 人工恢复的路径；archived 课程的 Active Sync Teacher 凭证：WeKnora 侧副本在归档收敛时即被清除（pause 后 `DELETE /datasource/:id/credentials/credentials`），本地 vault 副本由 tokens 保留策略负责回收。终态语义区分两类归档：结课归档（`archived`，`last_sync_error` 记录原因）保留 WeKnora 资源、可人工恢复；删除收敛（`purged`，`last_sync_error` 为空）已物理清除 WeKnora 资源，不可恢复，仅作对账账本。人工 `archived → active` 恢复后，数据源仍处 paused 且凭证已被清除：需人工 resume 并等待教师 token 下次刷新回写凭证，或直接触发一次同步请求（`convergeSyncRequests` 会回写凭证并 resume），否则课程表面恢复而内容同步保持停摆。

## course_teachers — 课程教师授权（多教师）

| 列 | 类型 | 说明 |
|---|---|---|
| `course_id` | bigint | 联合主键 |
| `teacher_email` | text | 联合主键 |
| `status` | text | `pending` / `active` / `revoking` / `revoked` / `revoke_failed` |
| `authorized_at` | timestamptz | 当前授权周期开始时间（重授权开新周期） |
| `revoked_at` | timestamptz | 撤销完成时间；未撤销为空 |
| `revoke_attempts` | int | 撤销收敛重试次数（默认 0） |
| `revoke_next_retry_at` | timestamptz | 下次撤销重试时间（指数退避） |
| `revoke_last_error` | text | 最近一次撤销失败原因（管理端展示用） |
| `revoke_exhausted_at` | timestamptz | 非空即重试耗尽（配合 `revoke_failed`），不再自动重试，待人工 |
| `updated_at` | timestamptz | |

索引：`(course_id, status)`（pending / revoking 消费扫描）。教师成员资格由 daemon 收敛：`pending` 由 sweep 加 admin；`revoking` 由撤销收敛移除 admin（保留独立的学生 viewer 资格）并置 `revoked`；重试耗尽置 `revoke_failed`；工作区删除完成后该课程未完成的撤销统一置 `revoked`。

## tokens — 教师凭证（vault）

| 列 | 类型 | 说明 |
|---|---|---|
| `teacher_email` | text | 主键，与 grants 的主教师对应 |
| `encrypted_access_token` | text | AES-GCM 加密信封（`v1.nonce.ciphertext.tag`） |
| `encrypted_refresh_token` | text | 同上 |
| `expires_at` | timestamptz | access token 到期（仅供参考，刷新策略以 401 为准） |
| `last_refreshed_at` | timestamptz | 最近一次刷新时间 |

约束：Portal 在授权确认时写入持久凭证；Portal 和 daemon 均可刷新并回写此表。Portal 刷新时仅更新读取时的凭证版本，不插入新行。共用授权的取舍见 [ADR 0012](../adr/0012-shared-canvas-authorization.md)。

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

保留策略：`left` 行保留 `ENROLLMENT_LEFT_RETENTION_DAYS`（默认 30）天后由 daemon `retention-cleanup` 删除（以 `updated_at` 为起点，即退课时刻）；`active` 行永不清除。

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

## content_sync_log — 内容同步投影

daemon 读取 WeKnora Canvas Data Source 的同步日志后投影到本表，供 Portal 只读展示课程内容同步状态；不承载供给或成员语义。

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | bigserial | 主键 |
| `course_id` | bigint | |
| `status` | text | `running` / `success` / `partial` / `failed` |
| `error` | text | 失败原因（展示用） |
| `started_at` | timestamptz | 上游同步开始时刻 |
| `finished_at` | timestamptz | 未完成时为空 |
| `observed_at` | timestamptz | daemon 投影写入时刻 |

索引：`course_id`、`observed_at`。

保留策略：无独立保留期变量，复用 `ROSTER_LOG_RETENTION_DAYS`（默认 90），按 `observed_at` 超期由 daemon `retention-cleanup` 删除。

## dlq — 失败重试队列

只承载可重放的 **provisioning 管线**与**学生成员**条目；课程管理副作用（pause / resume demand /
凭证推送 / 删除 / 教师撤销）的重试与终态在 `grants` / `course_teachers` 上，不写此表。

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | bigserial | 主键 |
| `course_id` | bigint | |
| `operation` | text | 操作名（管线步骤或 `add_member` / `remove_member`） |
| `payload` | jsonb | 操作参数（重放用） |
| `error` | text | 最近失败原因 |
| `retries` | int | 已重试次数（默认 0，指数退避） |
| `next_retry_at` | timestamptz | 下次回放时间 |
| `created_at` | timestamptz | |

索引：`next_retry_at`（回放扫描）、`course_id`。

终态处置：

- **不可重放**（未知操作、payload 缺参）：标记 `unreplayable: <原因>` 并 park。
- **重试达上限**：标记 `retry cap reached: <原错误>` 并 park，不再每轮 claim 后跳过。
- **`persist_*` 失败**：重放按 `external_id` 找回资源，补写映射；payload 不必记录创建时的 id。

park 即把 `next_retry_at` 推到约一年后；届时空放一次仍失败则再次 park。

保留策略：

- `created_at` 距今超过 `DLQ_RETENTION_DAYS`（默认 365）后由 daemon `retention-cleanup` 删除，是条目年龄的硬上限；parked / 达到重试上限的条目同样受限。
- 处置窗口以条目创建时间为起点，最长为保留期。
- park 固定推后 `next_retry_at` 365 天：保留期不大于 365 天时，条目在 resurface 前被清除；保留期大于 365 天时，条目会先 resurface 并被再次 park（marker 不叠加）。

## Portal 身份与授权表

- `portal_sessions`：opaque session，保存 Canvas user ID、当前 profile email/name、登录时捕获的 Canvas sis_user_id（LTI custom claim 或 OAuth profile，可空）与 LTI sub，以及 7 天到期时间；同一 Canvas user ID 可有多个独立 session。
- `portal_oauth_transactions`：一次性 state transaction。callback 后加密暂存 Canvas token 最多 10 分钟，并严格绑定 session ID、Canvas user ID 与 email；课程确认或登出后清空临时 token。
- `portal_consents`：以 `(teacher_email, course_id)` 记录逐课 consent。
- `portal_admin_allowlist`：以规范化 Canvas profile email 为主键；管理员权限不依赖 Canvas account role 或课程可见性。
- `portal_audit_events`：以 `actor_canvas_user_id` 记录稳定主体，并保存操作时 `actor_email` 快照；不记录 token、DLQ payload 或学生 PII。

## 设计原则

- 映射表即幂等依据：查无记录才创建，记录存在则校验修复；
- run-once 子命令消费任务时用 `FOR UPDATE SKIP LOCKED` 声明行：同一时刻的并发 claim 互斥，锁窗口之外的重复消费交由管线幂等步骤收敛；
- WeKnora 侧副作用操作失败后可从 `dlq.payload` 重放（仅限 dlq 承载的 provisioning 与学生成员操作）；
- 单步幂等管理命令不用队列：desired 状态已在实体行上，converge 按 `*_next_retry_at` 退避重试，按 `*_exhausted_at` 停止并等待人工。
