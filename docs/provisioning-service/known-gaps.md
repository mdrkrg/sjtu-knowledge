# 已知 Gap 记录

本文件记录评审中识别、经评估后暂不处理的七项 gap，避免后续重复评估。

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

## 5. 运维手工链路未自动化

- 位置：`grants` / `course_teachers` / `tokens` 三张表的手工调整（文档实施计划 5 节"多教师"与"课程异常"）
- 现象：主教师切换（调整 `course_teachers` 角色与 `grants` 主教师、凭证回写 WeKnora）、`archived → active` 人工兜底恢复、DLQ park/放弃条目的人工处置全部依赖运维直接查库改库，无 run-once 子命令；管理员 Portal 只读展示 DLQ 诊断，不提供控制操作。
- 原因：试点期异常面小、频率低，手工兜底可接受；管理员只读诊断与查库足以支撑。
- 后续：试点暴露需求后再实现（如 `swap-primary-teacher <courseId> <teacherEmail>`、`dlq-list` / `dlq-purge`、`restore-grant <courseId>`），届时补契约测试与 dry-run 支持。

## 6. DX 待办清单

- 位置：跨 daemon 与文档
- 现象：以下运维/开发体验缺口暂不处理：
  - vault 密钥轮换：信封已版本化（`v1.nonce.ciphertext.tag`），但无 re-encrypt 工具或文档化流程，`VAULT_ENCRYPTION_KEY` 是单点；
  - retention-cleanup 删除审计：PII/凭证删除不输出删除计数，合规审计缺记录（现有 trace 仅记录调用）；
  - 契约测试本地跑法：`TEST_DATABASE_URL` 只在 CI 注入，README 未记录本地跑法（compose 已有 `provisioning-db` 可直接用）；
  - 单课程状态 dump：grant / roster / dlq / log 全链路只读导出无子命令，排障依赖管理端页面与查库。
- 原因：均不阻塞试点功能闭环，属于上线后打磨项。
- 后续：上线排期排入后再逐项处理。

## 7. 预建用户 409 身份冲突属永久性失败，仍走全量 DLQ 退避

- 位置：`apps/provisioning-daemon/src/roster/sweep.ts`（`ensureUser` 调用链）、`src/pipeline/provision.ts`
- 现象：系统端点对"email 与 username 仅其一冲突"返回 409（见 api-reference.md）。本域内 username 恒为邮箱本地部分、同域邮箱一对一，正常数据流不可能触发；一旦触发即数据问题（如异构导入或手工建号），DLQ 会按退避重试到上限才停留 `error`。
- 原因：DLQ 不区分失败类别（与 gap 4 同类）；409 无专用分流，复用既有的"持续失败保持 error 待人工"路径。
- 后续：如需快速失败，可在 DLQ 增加不可重试类别（如按 `WeKnoraApiError.status === 409` 直接置 `error`），届时同步处理 gap 4 的退避节奏问题。

## 8. ~~归档清理后，在途同步可复活 WeKnora 侧凭证副本~~

> 由 WeKnora 部署侧解决 (commit 214a5b72cf1f8632162bb0a47dac746a35cbafe2)

- 位置：`apps/provisioning-daemon/src/roster/sweep.ts`（`archiveCourse` 的 pause → clear 序列）与 WeKnora `internal/application/service/datasource_service.go`（`attachCredentialPersister` 的 `OnCredentialsUpdated` → `MergeDataSourceCredentials`）。
- 现象：归档收敛先 pause 再 `DELETE /datasource/:id/credentials/credentials`，但 WeKnora 的 pause 不取消在途/已入队同步（`processSyncTask` 记录 `wasPaused` 后照常执行完）；同步过程中 Canvas connector 刷新 token 会经 `OnCredentialsUpdated` 无条件把 `{access_token, refresh_token}` 合并回 config——凭证 map 已被清空（nil）时也会先重建。若该回写落在清理之后，副本即复活。
- 后果：grant 已 `archived`，sweep 与 course-management 只认领 active/deleting，没有任何路径再次擦除；副本静默留存至工作区 purge，绕过本地 tokens 的 90 天保留期，违背 Account Disconnect 语义。触发窗口 = 归档时刻恰有一次同步在途（cron `0 */6 * * *` 或归档前入队任务），单课程概率低，长期必然出现。
- 修复方向：WeKnora 在凭证回写边界（`OnCredentialsUpdated` 闭包内现读状态）对 paused 数据源跳过持久化——Canvas refresh token 不轮换，丢弃 mid-run 刷新安全，resume 后以存量 refresh token 重刷；守卫不放在 `MergeDataSourceCredentials` 本体，OAuth Callback/Revoke 对 paused 数据源仍需可用。
