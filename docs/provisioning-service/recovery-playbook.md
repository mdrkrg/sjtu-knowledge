# 供给失败恢复 Playbook

面向运维与管理员：按 `grants.last_sync_error` 与 `dlq` 状态处置供给失败。
自动重放由 daemon 的 `watch` 循环承担（`DLQ_REPLAY_INTERVAL_MS`，默认 5 分钟），
本文只覆盖自动重放无法收敛的部分。

## 1. 信号

| 信号 | 含义 |
|---|---|
| `grants.status = 'pending'` | daemon 常规轮询会续跑；无需人工 |
| `grants.status = 'active'` | 供给完成；若 `lti_context_id` 为空，sweep 会在 scope 可用后回填 |
| `grants.status = 'error'` | 初始供给失败；教师卡片提供「重新授权」把 grant 置回 `pending` |
| `grants.status = 'reauthorize'` | 凭证失效 / 403 / 教师离课；教师重新授权后恢复 |
| `dlq.error like 'retry cap reached:%'` | 自动重试预算耗尽，已 park，待人工 |
| `dlq.error like 'unreplayable:%'` | 未知操作或 payload 缺参，已 park |

park 的处置窗口：

- park 把 `next_retry_at` 推后固定 365 天（不随保留期变化）；
- 默认保留期 `DLQ_RETENTION_DAYS=365`（按 `created_at` 计算）：条目在 resurface 前被
  `retention-cleanup` 删除，人工处置窗口以条目创建时间为起点；
- 保留期调到 365 天以上：条目会先 resurface 并被再次 park（marker 不叠加），仍需按 [一次性恢复 runbook](#4-一次性恢复-runbook) 人工处置。

## 2. 分类处置

| 失败类别 | 典型 `last_sync_error` / 现象 | 处置 |
|---|---|---|
| **scope 不足** | `Insufficient scopes on access token.`（403，`backfill_lti_context_id` 或 sweep `getCourse`） | ① 管理员确认 Canvas dev key 已启用所需 scope（见 §3）；② 教师对受影响课程点「重新授权」（grant → `pending`，用新 scope 重签 token）；③ `refresh` 不扩权：已停在 `error` 的课程不会被 sweep 自动接管（`claimActiveForSweep` 只取 active），需教师重走 OAuth，或运维按 §4 把 grant 置回状态 |
| **凭证过期 / 刷新失败** | `Expired access token.`、`token refresh failed` | 自动：管线与 sweep 遇 401 会刷新并重试；刷新令牌失效时标记 `reauthorize`，教师重新授权即可 |
| **配置类失败** | `Insufficient scopes`、权限不足 | 与 scope 同类；需管理员先修配置，教师再授权 |
| **基础设施失败** | `canvas down`、`db unavailable`、WeKnora 5xx | 自动重放（watch tick）处理；达上限 park 后按 §4 人工重跑 |
| **`persist_*` 失败** | `db unavailable` 且 `dlq.operation in (persist_tenant, persist_knowledge_base, persist_datasource)` | 自动重放整条管线；重放不感知已创建资源，可能重复创建。达上限 park 后按 §4 核对 WeKnora 侧资源与映射 |
| **成员收敛失败** | `add_member` / `remove_member` / `add_teacher_member` 条目 | 自动重放；退课后积压的 `add_member` 会在下一轮名单权威的 sweep 前短暂复活，届时收敛并退役旧条目（known-gaps #1） |

## 3. scope 修复前置条件

Canvas scope 在授权时确定，**refresh 不扩权**。因此：

1. 在 Canvas dev key 上启用 `url:GET|/api/v1/courses/:id`（以及默认并集里的其它 scope），并开启 enforce scopes；
2. 存量教师 token 仍缺 scope，**必须由教师本人再走一次 OAuth**（管理员与 CLI `grant` 都无法替代）；
3. 新授权签发的 token 自动携带正确 scope，之后供给、sweep、LTI 路由自愈。

## 4. 一次性恢复 runbook

```sql
-- ① 受影响课程与错误
select course_id, active_sync_teacher_email, status, last_sync_error, lti_context_id, updated_at
from grants where status in ('error', 'reauthorize') order by updated_at desc;

-- ② 条目状态（判断是否已 park）
select course_id, operation, error, retries, next_retry_at, created_at
from dlq order by id desc limit 100;
```

1. **scope / 凭证类**：确认 §3 后，让教师逐门点「重新授权」，或运维兜底
   `update grants set status='pending' where course_id = ...;`。
2. **基础设施类 park 条目**（`retry cap reached:`）：确认外部依赖恢复后，**同时**清零重试计数并把
   `next_retry_at` 改回当前时间，否则下一轮会立即因达上限再次 park：
   `update dlq set retries = 0, next_retry_at = now() where id = ...;`
3. **`persist_*` park 条目**：这些条目会整管线重放，但重放不感知已创建资源，可能重复创建。
   先核对 WeKnora 是否已创建资源：
   - 已创建 → 人工把映射写回 `grants`（`tenant_id` / `kb_id` / `ds_id`），或删除重复资源；
   - 然后**删除该 DLQ 条目**并把 grant 置回 `pending`（`update grants set status='pending' where
     course_id = ...;`），由常规管线按已落库映射续跑。
4. 验收：`grants.status='active'`、`lti_context_id is not null`、该课程 `dlq` 无 due 条目、
   下一轮 roster 不再 failed。

## 5. 相关文档

- `unified-course-center-spec.md`：自动续跑与 Portal 只读边界；
- `db-schema.md`：`dlq` park 语义与保留策略；
- `known-gaps.md`：#14（重授权入口在 Canvas 不可见时隐藏）、#15（重授权与 DLQ 重放并行）。
