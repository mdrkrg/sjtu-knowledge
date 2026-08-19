# 已知 Gap 记录

本文件记录评审中识别、经评估后暂不处理的四项 gap，避免后续重复评估。

## 1. DLQ `add_member` 重放不复查当前名单

- 位置：`apps/provisioning-daemon/src/dlq/replay.ts`（`ensureStudentActive` 直放）
- 现象：学生已退课后，积压的 `add_member` 条目重放会把学生重新置 `active` 加回租户，下一轮 sweep 再移除；撤销窗口多一轮。
- 原因：重放语义是"重放已记录操作"而非"重算当前状态"；若重放前复查名单，与并存的 `remove_member` 条目产生顺序竞态，反而引入不确定性。
- 后续：若需要，可在重放前以 `enrollments` 当前状态为准收敛，届时同步处理相反操作共存的排序问题。

## 2. 邮箱缺失的新学生无法供给

- 位置：`apps/provisioning-daemon/src/roster/sweep.ts`（`convergeRoster` 新增路径要求 email）
- 现象：远端新学生只有 sis id 无 email 时记 `partial` 且不消费（`roster_sync_log` 有原因）；sis id 降级只用于匹配已有行，不用于新增。
- 原因：文档已声明该边界（api-reference.md "邮箱缺失时身份键降级为学工号，仍不可读则无法匹配"）；成员建立链路以 email 为入参，且 `weknora_user_id` 约定取加成员响应。
- 后续：等确认 Canvas `read_email_addresses` 权限结果后再定。

## 3. abort 不等待 in-flight tick

- 位置：`apps/provisioning-daemon/src/watch.ts`、`src/main.ts`
- 现象：SIGTERM/INT 后 in-flight tick 不等待，进程退出前 tick 可能仍在运行。
- 原因：防重叠是有意设计；postgres 连接池关闭会等待未完成查询自然结束，in-flight tick 最多少跑几十秒。等待 in-flight 需暴露运行中 promise 并 `Promise.all`，收益低且有等待死锁面。
- 后续：如编排侧对优雅停机有严格超时要求再处理。

## 4. DLQ `claimDue` 无同实例去重、PG 锁窗口短

- 位置：`packages/provisioning-core/src/db/postgres-repositories.ts`（`claimDue` 事务结束锁即释放）、`apps/provisioning-daemon/src/server/memory.ts`
- 现象：并发 daemon 实例可双 claim 同一条目，`retries` 可能双算，退避节奏被打乱。
- 原因：与文档"锁窗口之外的重复消费交由管线幂等步骤收敛"（db-schema.md）一致；`markFailed` 用原子自增，操作本身幂等，只影响退避节奏不影响正确性。DLQ 条目 id 唯一，同实例单 run 内不会重复 claim，同实例去重无对象。
- 后续：如需严格退避节奏，可在 PG 实现加实例内 claimed 集合或将 claim 与处理放入同一事务。
