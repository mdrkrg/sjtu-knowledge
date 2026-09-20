# 课程管理副作用重试归属实体

## 背景

- 课程管理副作用（暂停 / 恢复同步 / 凭证推送 / 删除 / 教师撤销）是 level-triggered 期望态；期望态已在实体行：`grants.sync_paused_at`、`sync_requested_at`、`status`，`course_teachers.status`。
- 原实现把失败写入 DLQ（`pause_datasource` / `trigger_sync` / `delete_workspace` / `remove_teacher_member`），与期望态构成两份真相：
  - 期望态被命令取消后，陈旧条目仍会到期重放；
  - 成功退役条目与重放存在快照竞态，条目可能被覆盖或复活；
  - 逐操作的重试 / 退避 / park 与管线重放语义混用，恢复无法定向。
- 规格要求有界重试与可见终态，且失败不得产生无界后台负载（course-management-spec #52、#103）。

## 决策

- 每个操作的 `attempts` / `next_retry_at` / `last_error` / `exhausted_at` 记录在实体行：`grants` 的 `sync_pause_*` / `sync_request_*` / `credential_push_*` / `delete_*`，`course_teachers` 的 `revoke_*`（耗尽配合 `revoke_failed`）。
- converge 按 due 且未耗尽 claim（`FOR UPDATE SKIP LOCKED`）；成功定向落地并清预算，失败按指数退避定向写入（默认 8 次、30s 基数、30m 上限），耗尽停止自动重试。
- 失败写带期望态守卫：期望态已取消时丢弃迟到失败；成功落地不覆盖其他操作的重试态。
- 失败与清零的字段映射集中在 `provisioning-core`：`managementFailureFields` / `revokeFailureFields`（见 `packages/provisioning-core/src/repositories.ts`）与 `cleared*Retry()`（见 `packages/provisioning-core/src/types.ts`）。映射按实体类型校验，并由 `repositories.test.ts` 锁定每个操作的精确字段集；两个后端只保留各自的期望态守卫与持久化，不再各持一份分支。
- 管理副作用不再入 DLQ；DLQ 只承载可重放的 provisioning 管线与学生成员条目。
- Portal 只读展示重试与耗尽诊断；重发命令（resync / resume）或运维按 recovery-playbook 定向重置预算。

## Considered Options

- 继续用 DLQ 承载管理操作：否决。两份真相需要额外去重、退役与重查期望态，跨表事务与漂移风险高于实体列；本分支修复的竞态正由该结构产生。
- 通用侧表 `management_retry_state(course_id, operation, ...)`：暂缓。存储已抽象在 repository 接口后（`ManagementOperation` / `ManagementFailure`，见 `packages/provisioning-core/src/repositories.ts`）；出现操作数明显增长且新操作不带独立期望态列、第二类实体需要同一语义、需要跨操作统一调度或 attempt 审计时再迁移。
- jsonb 单列：否决。due / claim 需表达式索引，写入需读改写或 `jsonb_set`，DB 侧无默认值 / 类型 / 约束，运维 SQL 与读取层都要解析；收益仅是省 DDL。
- 不自动重试、失败即交运维：否决。仍需 `exhausted_at` 式停止标志才能满足 #52；瞬时 5xx 全部转为人工工单，且 delete / revoke（有接替教师时）/ credential_push 没有用户可重发的入口。

## Consequences

- `grants` 增 16 列、`course_teachers` 增 4 列；新增管理操作需要一次迁移、在共享字段映射里加一项、两后端各加一条期望态守卫、并补一条映射契约测试，属已知成本。
- 期望态、claim 锁与重试状态同处单行：写入原子且定向，迟到失败不会覆盖其他操作或已取消的期望态。
- 默认预算下瞬时故障约 61 分钟自愈，超时后由人工按 recovery-playbook 重置对应操作。
- 升级前的管理操作 DLQ 条目已无 replay handler，重放会 park 为 `unreplayable:`，实际状态由实体收敛接管。
- 迁移到侧表是机械的列→行替换，Portal 接口与诊断语义不变。
