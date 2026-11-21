# 已知 Gap 记录

本文件记录评审中识别、经评估后暂不处理的 gap，避免后续重复评估。已关闭条目已删除：原 #2/#7/#8/#9 随身份键转为 `sis_user_id`；#12/#13 由 DLQ park 与兜底可重放修复；#17 由 claim 释放配对与退役条目复查修复。

条目请以标题而非编号引用，编号保留历史空洞。

## 1. DLQ `add_member` 重放的复活窗口 ≤ 一个 sweep 间隔

- 位置：`apps/provisioning-daemon/src/dlq/replay.ts`（`ensureStudentActive` 直放）、`src/roster/sweep.ts`（`convergeRoster` 的 `removalsAuthoritative` 与 `deleteByCourse`）
- 现象：学生退课后、下一轮名单权威的 sweep 之前，积压的 `add_member` 条目重放会把学生重新置 `active` 加回租户；名单权威的 sweep 收敛后会退役该条目并移除成员。窗口为「退课后到下一轮名单权威的 sweep」，上限一个 sweep 间隔。
- 原因：重放语义是"重放已记录操作"而非"重算当前状态"；若重放前复查名单，与并存的 `remove_member` 条目产生顺序竞态，反而引入不确定性。sweep 仅在名单权威（非全行缺 `sis_user_id` 的 fail-closed 轮次）时退役成员条目，因此 fail-closed 轮次该窗口继续存在。
- 后续：若窗口不可接受，可在重放前以 `enrollments` 当前状态为准收敛，届时同步处理相反操作共存的排序问题。
- 状态：保留（窗口上界为一个 sweep 间隔，试点观察）。

## 3. 硬杀进程不保证等待 in-flight tick

- 位置：`apps/provisioning-daemon/src/watch.ts`（abort 路径 `await Promise.allSettled([...inFlight])`）、`src/main.ts`
- 现象：`kill -9`、容器被强制回收或节点断电时，正在执行的 tick 不会被等待，进程随时可能消失；优雅停机
  （SIGTERM/INT）由 watch 排空 in-flight 后再退出，正常部署与重启不受影响。
- 原因：可等待性只覆盖可捕获的退出信号；不可捕获的强杀没有可等待的执行上下文，残留的半成品只能靠管线幂等
  （按 `external_id` 找回资源，见 ADR 0010）在重放时收敛。
- 后续：无需在 daemon 侧补等待逻辑；若编排侧使用强杀，接受一次幂等重放。

## 4. DLQ `claimDue` 无同实例去重、PG 锁窗口短

- 位置：`packages/provisioning-core/src/db/postgres-repositories.ts`（`claimDue` 事务结束锁即释放）、`apps/provisioning-daemon/src/server/memory.ts`
- 现象：并发 daemon 实例可双 claim 同一条目，`retries` 可能双算，退避节奏被打乱。
- 原因：与文档"锁窗口之外的重复消费交由管线幂等步骤收敛"（db-schema.md）一致；`markFailed` 用原子自增，操作本身幂等，只影响退避节奏不影响正确性。DLQ 条目 id 唯一，同实例单 run 内不会重复 claim，同实例去重无对象。
- 后续：如需严格退避节奏，可在 PG 实现加实例内 claimed 集合或将 claim 与处理放入同一事务。

## 5. 运维手工链路未自动化

- 位置：`grants` / `course_teachers` / `tokens` 三张表的手工调整（文档实施计划 5 节"多教师"与"课程异常"）
- 现象：主教师切换（调整 `course_teachers` 角色与 `grants` 主教师、凭证回写 WeKnora）、`archived → active` 人工兜底恢复、DLQ park/放弃条目与实体 `*_exhausted_at`（含 `revoke_failed`）的人工重置全部依赖运维直接查库改库，无 run-once 子命令；管理员 Portal 只读展示 DLQ 与实体重试诊断，不提供控制操作。教师课程卡片对 `revoke_failed` 同样只读（仅展示撤销失败，不提供重新授权或重试撤销入口），无接替教师时由工作区删除收敛统一置 `revoked`。
- 原因：试点期异常面小、频率低，手工兜底可接受；管理员只读诊断与查库足以支撑。
- 后续：试点暴露需求后再实现（如 `swap-primary-teacher <courseId> <teacherEmail>`、`dlq-list` / `dlq-purge`、`restore-grant <courseId>`），届时补契约测试与 dry-run 支持。

## 6. DX 待办清单

- 位置：跨 daemon 与文档
- 现象：以下运维/开发体验缺口暂不处理：
  - vault 密钥轮换：信封已版本化（`v1.nonce.ciphertext.tag`），但无 re-encrypt 工具或文档化流程，`VAULT_ENCRYPTION_KEY` 是单点；
  - 契约测试本地跑法：`TEST_DATABASE_URL` 只在 CI 注入，README 未记录本地跑法（compose 已有 `provisioning-db` 可直接用）；
  - 单课程状态 dump：grant / roster / dlq / log 全链路只读导出无子命令，排障依赖管理端页面与查库。
- 原因：均不阻塞试点功能闭环，属于上线后打磨项。
- 后续：上线排期排入后再逐项处理。

## 10. 无学工号的用户不入列、不建号、不授成员资格（fail-closed）

- 位置：`apps/provisioning-daemon/src/roster/sweep.ts`（`convergeRoster` 无 sis 学生跳过、`convergeCourseTeachers` 无 sis 教师仅记 partial 不入 DLQ）、`apps/provisioning-daemon/src/pipeline/provision.ts`（consent-time sis 缺失时跳过教师供给）、`apps/provisioning-web/src/routes/api/authorize/confirm.ts`（session sis 优先、缺失时回退 profile，均无则落 null）
- 现象：Canvas 侧无 `sis_user_id` 的学生不入 `enrollments`（远端行记 `partial`：`enrollment missing sis user id`）；无 sis id 的教师不建 WeKnora 账号、不授成员资格，sweep 每轮记 `teacher ... has no sis user id in Canvas; membership deferred`，行保持 pending。移除侧对称护栏：远端学生行存在但无一可识别时，本轮移除整体跳过并记 `partial`（视为数据质量故障而非名单真相，防全量误撤销成员资格）；空名单、仅教师行、或至少一行可识别时移除照常收敛。两类用户的 LTI launch 均渲染「名单尚未同步」失败页（或 claim 缺失时落「服务配置错误」页）。
- 原因：
  - `sis_user_id` 是唯一身份键，WeKnora 账号邮箱为其确定性编码（`<sis>@users.lti.invalid`，见 ADR 0003 `docs/adr/0003-lti-sis-identity-key.md`）；launch 解析只做该合成邮箱的精确等值查找、fail-closed 不建号。
  - 以真实 email 降级建号不可行：email 账号对 launch 解析不可达，且 sis 后到时会产生双账号、无清理路径。
  - 外部协作者、访客等无 SIS pseudonym 的账号属于此类。
  - Canvas 在 SIS 数据可读时对无 SIS pseudonym 的用户返回 `sis_user_id: null` 而非缺键，连接器（`canvas-http.ts`）与 Portal profile 读取均把 `null`/空串归一为缺失。
- 影响面：仅 LTI 免登（及租户内以该账号身份的操作）；Portal 授权（primary_email 键）、credential、供给、文件同步、常规注册/邀请路径不受影响，LTI 入口仅面向有学工号身份的师生。暂态缺失（Canvas 侧数据/权限后到）由 sweep 收敛自愈——教师经 Canvas 教师列表（嵌套 `user.sis_user_id`），学生经名单刷新；永久缺失（SIS 未覆盖该用户、课程级 `read_sis` 被实例覆写关闭）持续 partial 日志，即为观测面。
- 后续：若部署侧出现大面积缺失，先核对 Canvas 课程级 `read_sis`（`true_for` 默认含 Teacher/StudentEnrollment，实例可覆写）与用户是否存在带学工号的根账号伪身份；不引入 email 兜底建号。若外部协作者场景出现，再议第二命名空间或拒登页文案分流。

## 11. 学号变更需人工运维合并账号，不做自愈

- 位置：身份键方案全局（确定性邮箱 `<sis>@users.lti.invalid` 以学工号为根）
- 现象：升学、转专业、SIS re-key 等导致 `sis_user_id` 变更后，下一轮 sweep 以新键建新账号并加成员；旧账号成为孤儿（知识库、会话留存但不可达）。身份映射无跨键连续性（原绑定推送方案的唯一优势场景）。
- 决定：**不做自愈**。处置：人工运维合并——将旧账号邮箱/username 改写为新键合成值（`<新 sis>@users.lti.invalid`），使新键确定性查找命中旧账号，按需迁移/留存 KB 数据。必要时以 enrollments 历史行（旧 sis id ↔ weknora_user_id）为对照表。
- 后续：若变更频率可观测且非零，再议批量迁移脚本或账号改名自愈（WeKnora admin 改邮箱能力待确认，若无则直改数据库）；当前按低频事件接受。

## 14. 重新授权在 Canvas 课程列表不可用时隐藏

- 位置：`apps/provisioning-web/src/routes/courses/index.tsx`（`canReauthorize` 的 `canvasVisible` 前置条件）
- 现象：失败原因就是凭证失效时，`/api/courses` 拿不到 Canvas 课程列表 → `canvasVisible: false` → `error` 课程不显示 `重新授权`，需先走顶部「Canvas 连接失效」重连（不携带 `courseId`、不产生 consent）再回到卡片。
- 原因：`canvasVisible` 同时承担「Canvas 真实存在」与「凭证可用」两个含义，后者本就由顶部横幅表达。
- 后续：若教师反馈入口难找，可对本地存在且 `canvasVisible: false` 的 `error` 课程保留入口，或在横幅里明示「重连后需再回到课程卡片确认」，文案收敛前不动授权规则。
- 状态：保留（未处理，试点观察）。

## 15. 重新授权与 DLQ 重放并行跑同一管线

- 位置：`apps/provisioning-web/src/server/provisioning/authorize.ts`（`applyLocalTransition` 的 `requeue` 分支）与 `apps/provisioning-daemon/src/dlq/replay.ts`
- 现象：重新授权不消费旧 DLQ 条目，旧条目退避到期后仍会重放同一课程管线：最多产生一次额外的 `resume_datasource` + `trigger_sync`（幂等，无资源重复）；若重新授权后的续跑再次失败，会再入一条新 DLQ 条目，连续点击将线性增加条目数。
- 原因：Portal 对 DLQ 完全只读（规格要求），不能标记旧条目成功；`grant.status` 回到 `pending` 与 DLQ 条目共存是两套独立的重试信号。
- 后续：若观测到噪声，可由 daemon 在 `persist_active` 成功时清理同课程旧条目，或在 Portal 侧按 grant 状态对「已请求续跑」去重（同状态重复点击不重复写）。
- 状态：已缓解。daemon 在 `persist_active` 成功后退役同课程的旧 provisioning 条目，不再有额外重放；Portal 的重新授权只在 grant 处于 `error` 时应用 `requeue`（`nextGrantState` 决定），重复点击在 `pending` 期间不产生新条目。同一重放批次内的快照退役竞态已一并修复（claim 所有权释放 + 重放前按 id 复查条目存在性）。

## 16. OAuth 逃逸入口且 Canvas 剥离 profile sis 时，教师成员资格等待一个 sweep 间隔

- 位置：`apps/provisioning-web/src/routes/api/auth/canvas/callback.ts`（无会话 cookie 的第一方逃逸路径）、`apps/provisioning-web/src/routes/api/authorize/confirm.ts`（consent sis 捕获）、`apps/provisioning-web/src/server/auth/session.ts`（session sis 传播）、`apps/provisioning-daemon/src/roster/sweep.ts`（grant 回填）、`apps/provisioning-daemon/src/pipeline/provision.ts`（教师预建）
- 现象：Canvas 实例（如 release/2022-12-21.68）的 `/users/self/profile` 不返回 `sis_user_id` 时，经 OAuth 逃逸路径（请求完全无门户会话 cookie，因此没有 LTI 注入的 sis claim）进入且未 LTI launch 的教师 consent 捕获落空；供给仍成功（教师步骤因 `active_sync_teacher_sis_user_id` 为空而跳过），教师 WeKnora admin 成员与 grant 身份列要等下一轮 sweep 从 Canvas 教师列表（嵌套 `user.sis_user_id`）解析后才收敛，窗口上限为一个 sweep 间隔（默认 6h）。窗口内 Portal 显示「课程空间可用；你的管理员权限正在开通」，同步控制为「等待开通」。正常 Canvas 嵌入流程（LTI launch 建会话后再连接凭证）不受影响：session 已带 `$Canvas.user.sisSourceId`。
- 原因：`provision.ts` 的教师成员步骤刻意位于 Canvas 读取之前（无 token 依赖）；OAuth 逃逸路径没有 LTI 的自定义 claim 通道，而该校版本的 profile 序列化会剥离 `sis_user_id`。LTI 入口不受影响（`sis_user_id=$Canvas.user.sisSourceId` 注入 launch claim，session 落列后 consent 直接可用）。
- 处置：sweep 每轮对仍为空的 grant 从教师列表 null-only 回填，只为补齐供后续管线/DLQ 重放读取的身份列；教师成员资格本身由同一轮 sweep 的教师收敛（同样读教师列表）授予，与该列是否为空无关。consent 侧「session sis 优先」不构成本场景的缓解——session 的 sis 来自登录时同一次 profile 调用，同为 null，它只是省掉 consent 时的一次 profile 读。若要消除窗口，需在供给内用已加载 token 做一次 best-effort 教师收敛（设计取舍另议）。
- 状态：接受（窗口有界，且仅限 OAuth 逃逸入口 + profile 剥离的 Canvas 实例）。

## 17. 确认撞上在途删除时不排队，需删除落地后再次确认

- 位置：`packages/provisioning-core/src/types.ts`（`nextGrantState` 的 `defer`）、`apps/provisioning-web/src/server/provisioning/authorize.ts`
- 现象：教师在工作区删除进行中（`deleting` / `delete_error`）确认重新授权时，grant 一行都不动——在途删除不允许取消，本阶段也没有承载「稍后应用」的意图记录。确认请求本身成功（consent 与凭证照常落库），但反馈明确告知本次未生效、需在课程可重新授权后再试，避免把静默丢弃说成「已受理」。
- 后续：写边界收敛的下一阶段把重新授权改为 `grants.requeue_requested_*` 期望态需求，由 daemon 在 poll tick 消费：删除落地后自动重建，文案升级为「已受理，删除完成后将自动重建」；删除预算耗尽时需求被丢弃并把原因写进 `last_sync_error`。
- 状态：保留（本阶段如实反馈，不排队）。

## 18. 工作区已清除 / 删除失败时，课程无法从卡片移除授权

- 位置：`packages/provisioning-core/src/status.ts`（`REVOCATION_BLOCKED_STATUSES`）、`apps/provisioning-web/src/shared/course-center.ts`（`canRevokeAuthorization`）
- 现象：`purged` / `deleting` / `delete_error` 上不提供「撤销授权」。撤销既可能重新触发删除，也可能要求对 daemon 所有的映射列做字段手术，而这两类状态下映射与删除预算都不代表可安全取消的中间态。教师若想彻底清掉卡片上的这门课，只能保留该行（它是重建入口），不能自行移除。
- 原因：`listTeacherCourses` 刻意让 `purged` grant 对该教师的任何教师行可见（含 `revoked`），否则删除者本人再也看不到重建入口（#62 的卡死形态）。因此「撤销」在这些状态上没有可表达的终态：关掉教师行后卡片仍会以「重新授权」回来。
- 后续：若试点出现「已删除的课程一直挂在列表里」的噪声，加显式的移除语义（如 `course_teachers.dismissed_at`），不要复用 revoke。取消在途删除本身需要 write-ahead 标记，另立设计。
- 状态：接受（卡片与仓库读同一份 `REVOCATION_BLOCKED_STATUSES`，动作与服务端不再漂移）。
