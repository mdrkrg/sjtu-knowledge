# 供给失败恢复 Playbook

面向运维与管理员：按 `grants.last_sync_error`、实体重试字段与 `dlq` 状态处置供给失败。
自动重放由 daemon 的 `watch` 循环承担（`DLQ_REPLAY_INTERVAL_MS`，默认 5 分钟），
本文只覆盖自动重放无法收敛的部分。课程管理副作用（暂停 / 恢复同步 / 删除 / 撤销 / 凭证推送）
由实体字段做有界退避重试，耗尽后停止并等待人工。

## 1. 信号

| 信号 | 含义 |
|---|---|
| `grants.status = 'pending'` | daemon 常规轮询会续跑；无需人工 |
| `grants.status = 'active'` | 供给完成；若 `lti_context_id` 为空，sweep 会在 scope 可用后回填 |
| `grants.status = 'error'` | 初始供给失败；教师卡片提供「重新授权」把 grant 置回 `pending` |
| `grants.status = 'reauthorize'` | 凭证失效 / 403 / 教师离课；教师重新授权后恢复 |
| `dlq.error like 'retry cap reached:%'` | 自动重试预算耗尽，已 park，待人工 |
| `dlq.error like 'unreplayable:%'` | 未知操作或 payload 缺参，已 park |
| `grants.*_exhausted_at` 非空（`sync_pause_*` / `sync_request_*` / `credential_push_*` / `delete_*`） | 对应管理操作重试耗尽，自动重试已停止，待人工 |
| `course_teachers.status = 'revoke_failed'` | 教师撤销重试耗尽（`revoke_exhausted_at` 非空），待人工 |

迁移语义：升级前入队的 `pause_datasource` / `delete_workspace` / `remove_teacher_member` 条目已无重放
handler（对应副作用改由实体收敛循环重试）。它们首轮重放即 park 为 `unreplayable:`，属预期迁移路径而非
故障，实际状态仍由实体字段收敛；条目无需人工处置，留待保留期清理。

park 的处置窗口：

- park 把 `next_retry_at` 推后固定 365 天（不随保留期变化）；
- 默认保留期 `DLQ_RETENTION_DAYS=365`（按 `created_at` 计算）：条目在 resurface 前被
  `retention-cleanup` 删除，人工处置窗口以条目创建时间为起点；
- 保留期调到 365 天以上：条目会先 resurface 并被再次 park（marker 不叠加），仍需按 [一次性恢复 runbook](#4-一次性恢复-runbook) 人工处置。

## 2. 分类处置

| 失败类别 | 典型 `last_sync_error` / 现象 | 处置 |
|---|---|---|
| **scope 不足** | `Insufficient scopes on access token.`（Canvas 403，三个入口见 [scope 不足](#3-scope-不足现象与修复前置条件)） | 按 [scope 不足](#3-scope-不足现象与修复前置条件) 补齐 dev key scope，再由教师重新授权；`refresh` 不扩权 |
| **凭证过期 / 刷新失败** | `Expired access token.`、`token refresh failed` | 自动：管线与 sweep 遇 401 会刷新并重试；刷新令牌失效时标记 `reauthorize`，教师重新授权即可 |
| **Portal 的 OAuth 客户端配置错误** | Canvas token 端点返回 `invalid_client`，Portal 显示 Canvas 暂不可用 | 检查 Portal 的 Canvas Developer Key 配置，不要求教师重新授权 |
| **配置类失败** | `Insufficient scopes`、权限不足 | 与 scope 同类；需管理员先修配置，教师再授权 |
| **WeKnora 平台 key 能力缺失** | `find_knowledge_base` 等步骤 403 `Forbidden: API key scope does not allow this operation` | 按 [api-reference §2](./api-reference.md) 补齐平台 key 能力，DLQ 自动重放收敛 |
| **基础设施失败** | `canvas down`、`db unavailable`、WeKnora 5xx | 自动重放（watch tick）处理；达上限 park 后按 §4 人工重跑 |
| **管理副作用耗尽** | 某个 `*_exhausted_at` 非空，或 `course_teachers.status='revoke_failed'` | 确认外部依赖恢复后按 §4 重置该操作的预算；管理端课程详情「管理操作重试」只读展示 attempts / next / 最后错误 |
| **`persist_*` 失败** | `db unavailable` 且 `dlq.operation in (persist_tenant, persist_knowledge_base, persist_datasource)` | 自动：重放按 `external_id` 找回资源，补写映射并续跑 |
| **成员收敛失败** | `add_member` / `remove_member` / `add_teacher_member` 条目 | 自动重放；退课后积压的 `add_member` 会在下一轮名单权威的 sweep 前短暂复活，届时收敛并退役旧条目（known-gaps #1） |

## 3. scope 不足：现象与修复前置条件

现象（同一错误的三个入口）：

- `put_credentials` 入 DLQ：`last_sync_error` 为 `failed to update credentials: invalid credentials: {"errors":[{"message":"Insufficient scopes on access token."}]}`，WeKnora 用推送的 token 调 `GET /api/v1/users/self` 校验凭据；
- `backfill_lti_context_id` 或 sweep 的 `getCourse` 返回 403；
- WeKnora 目录/文件同步以同一错误失败（此时供给可能已 active）。

Canvas scope 在授权时确定，**refresh 不扩权**；修复必须先改 dev key 再发布代码——`require_scopes` 下请求列表里任一 scope 未在 key 上启用，Canvas 即拒绝签发 token（`must_only_include_valid_scopes`），提前发布会连带 Portal 登录失败。步骤：

1. 在 Canvas dev key 上启用默认并集的全部 scope 并开启 enforce scopes（route 名已按 `release/2022-12-21.68` 与当前 master 双版本核对）：
   - Portal / daemon：`url:GET|/api/v1/users/:user_id/profile`、`url:GET|/api/v1/courses`、`url:GET|/api/v1/courses/:id`、`url:GET|/api/v1/courses/:course_id/enrollments`；
   - WeKnora Canvas 连接器：`url:GET|/api/v1/users/:id`（`Ping` 调 `/api/v1/users/self`，`:id` 即 `self`）、`url:GET|/api/v1/courses/:course_id/folders/:id`（根目录以 `root` 作 folder id）、`url:GET|/api/v1/folders/:id`、`url:GET|/api/v1/folders/:id/folders`、`url:GET|/api/v1/folders/:id/files`、`url:GET|/api/v1/files/:id`；
   - key 的「allow includes」需开启（否则 `include[]` 被过滤）；`include[]=sis_user_id` 只是声明字段，SIS 可见性由课程级 `read_sis` 决定（见 [api-reference §1](./api-reference.md)）。
2. 存量教师 token 仍缺 scope，**必须由教师本人再走一次 OAuth**（管理员与 CLI `grant` 都无法替代）；已停在 `error` 的课程不会被 sweep 自动接管（`claimActiveForSweep` 只取 active），需教师重走 OAuth，或运维按 §4 把 grant 置回状态；
3. 新授权签发的 token 自动携带正确 scope，之后供给、sweep、WeKnora 文件同步与 LTI 路由自愈。

## 4. 一次性恢复 runbook

```sql
-- ① 受影响课程与错误
select course_id, active_sync_teacher_email, status, last_sync_error, lti_context_id, updated_at
from grants where status in ('error', 'reauthorize') order by updated_at desc;

-- ② 条目状态（判断是否已 park）
select course_id, operation, error, retries, next_retry_at, created_at
from dlq order by id desc limit 100;

-- ③ 已耗尽的管理操作（自动重试已停止）
select course_id, status, sync_pause_exhausted_at, sync_request_exhausted_at,
       credential_push_exhausted_at, delete_exhausted_at
from grants
where sync_pause_exhausted_at is not null or sync_request_exhausted_at is not null
   or credential_push_exhausted_at is not null or delete_exhausted_at is not null;

select course_id, teacher_email, status, revoke_attempts, revoke_last_error, revoke_exhausted_at
from course_teachers where status = 'revoke_failed';
```

1. **scope / 凭证类**：确认 §3 后，让教师逐门点「重新授权」。运维兜底按当前状态：
   `error` → `pending` 由管线续跑（`update grants set status='pending' where course_id = ...;`）；
   `reauthorize` → `active` 不重跑管线（`update grants set status='active', last_sync_error = null
   where course_id = ... and status = 'reauthorize';`）。
2. **基础设施类 park 条目**（`retry cap reached:`）：确认外部依赖恢复后，**同时**清零重试计数并把
   `next_retry_at` 改回当前时间，否则下一轮会立即因达上限再次 park：
   `update dlq set retries = 0, next_retry_at = now() where id = ...;`
3. **`persist_*` 条目**：watch 会按 `external_id` 补写映射。若反复失败，核对 WeKnora 是否已升级，以及资源的 `external_id` 是否与[该课程的键](../adr/0010-provisioning-resource-external-id.md)一致。不要用同名资源的 id 手工填表。
4. **管理副作用耗尽**：确认外部依赖恢复后重置对应操作的预算并令其立即到期。
   **哪些能靠 Portal 重发重置**（其余只能走下面的 SQL）：

   - `sync_request`：卡片「恢复同步」重发会重置（`resync` 清空 sync request 预算）；
   - `delete`：由最后一次撤销触发（无剩余教师时置 `deleting` 并清 delete 预算）；
   - `revoke`：无接替教师时由工作区删除收敛统一置 `revoked`，无需重置；有接替教师时教师卡片
     不提供「重新授权」入口，按下面 SQL 把该行置回 `revoking` 并清零预算；
   - `pause`：必须先「恢复同步」（resume 清 pause / sync_request 预算）再重新「暂停同步」；已处于
     目标状态时 Portal 直接返回 unchanged，不会重置；
   - `credential_push`：没有任何 Portal 命令驱动，只会由一次成功的凭证刷新扇出清空，否则用下面的 SQL。

   ```sql
   -- 暂停 / 恢复同步 / 凭证推送 / 删除（按耗尽的那组字段替换前缀），
   -- 同时清掉 *_last_error 与 last_sync_error（管理端顶部 Alert 读后者）：
   update grants
   set sync_pause_attempts = 0, sync_pause_next_retry_at = null,
       sync_pause_exhausted_at = null, sync_pause_last_error = null,
       last_sync_error = null
   where course_id = ...;

   -- 教师撤销
   update course_teachers
   set status = 'revoking', revoke_attempts = 0, revoke_next_retry_at = null,
       revoke_exhausted_at = null, revoke_last_error = null
   where course_id = ... and teacher_email = '...';
   ```

5. 验收：`grants.status='active'`、`lti_context_id is not null`、该课程 `dlq` 无 due 条目、
   下一轮 roster 不再 failed。

## 5. 相关文档

- `unified-course-center-spec.md`：自动续跑与 Portal 只读边界；
- `db-schema.md`：实体重试字段、`dlq` park 语义与保留策略；
- `known-gaps.md`：#14（重授权入口在 Canvas 不可见时隐藏）、#15（重授权与 DLQ 重放并行）。
