# Provisioning Portal 首期需求

> 本文描述首期交付边界。后续教师撤销、Course Sync Pause 和 Active Sync Teacher 自动接替由
> [课程管理能力规格](./course-management-spec.md) 扩展并取代本文对应的排除项。

> 教师授权与课程管理的信息架构、单课程授权、同步状态和 DLQ Portal 边界由
> [统一课程中心规格](./unified-course-center-spec.md) 扩展并取代本文对应要求。

## 目标与边界

Provisioning Portal 是独立 SSR 应用 `apps/provisioning-web`，与 `apps/provisioning-daemon` 独立运行，共享同一 Provisioning PostgreSQL。Portal 补齐浏览器入口，不替代 daemon；不得修改 daemon 的六张事实表语义、消费协议或执行职责。

Daemon 继续负责：

- pending grant 供给与 WeKnora 资源创建；
- Canvas token refresh；
- roster sweep；
- DLQ claim、执行、退避和成功/失败更新。

Portal 负责：

- Canvas OAuth 登录、Portal session 与教师课程授权；
- 单课程 consent；
- 管理员状态查询与只读 DLQ 诊断；
- 管理员 allowlist 维护；
- Portal 自身操作审计。

首期固定单一 Canvas Instance，复用 daemon 的 Canvas 配置。多实例需要独立的数据模型和迁移，不属于本期。

## 教师流程

1. 教师通过 Canvas OAuth 登录。Authorization Session 使用一次性 state、10 分钟 TTL、原子消费和固定 callback。
2. callback 获取 Canvas profile；`id` 建立 Portal session 身份，`primary_email` 作为教师 credential 和授权键。本部署假设二者稳定绑定。LTI 侧教师 WeKnora 账号以学工号为键（合成邮箱 `<sis_user_id>@users.lti.invalid`），与本授权键相互独立。
3. callback token 加密暂存于 Authorization Session；若已有可用正式 credential，后续课程操作优先复用正式 credential。
4. Portal 将 credential 当前可见的 active `TeacherEnrollment` 课程与本地授权/供给课程合并到 Teacher Course Center；Canvas credential 不可用时仍展示本地课程。
5. 教师逐门选择课程，并在确认 Dialog 中显式确认 consent；不提供批量授权。
6. 首次确认将 credential 写入现有 `tokens`，为该课程创建或更新 pending grant、写入 pending `course_teachers` 和 consent，并清空已消费的临时 token；daemon 下轮继续执行供给。
7. 每门课程写入 Portal 自有 consent 记录，记录教师、课程、授权时间、确认时间和条款版本。重复提交必须幂等。

已有 grant 的课程按统一课程中心规格返回独立、面向课程的状态；重复授权不得覆盖 daemon 已生成的资源字段或状态，也不得以未处理异常形成 503 页面。

首期不提供教师撤回课程授权或断开 Canvas；后续行为见课程管理能力规格。首期不得展示一个不会实际停止 daemon 同步的“撤回”按钮。

## 管理员界面（由统一课程中心规格扩展）

管理员身份由 Canvas profile email 判定，不依赖 Canvas account role 或课程可见性。allowlist 存在 Portal 自有表，支持环境变量初始引导。管理员可：

- 按 grant status、课程 ID、primary teacher、term 筛选；
- 查看课程详情、tenant/KB/data source ID、最近同步错误；
- 查看 teacher 状态、roster 最近结果和只读 DLQ 条目；
- 查看学生 active/left 数量，不显示学生 email、SIS ID 或完整名单；
- 新增或移除管理员 allowlist 成员，但不得删除最后一名管理员。

Portal 不提供 DLQ retry、提前到期、批准或执行操作。自动重放由 daemon 的 watch 循环按 `DLQ_REPLAY_INTERVAL_MS` 承担，运维人员在 Portal 外对 park 条目人工处理；Portal 不表示重放已排队或执行。

以下能力不属于首期；其中教师撤销、Course Sync Pause、Active Sync Teacher 自动接替及其可靠删除协议已由课程管理能力规格定义：

- teacher authorization revocation 与 Account Disconnect；
- Course Sync Pause；
- archive/restore；
- Active Sync Teacher 自动接替；
- DLQ abandon/delete；
- 管理员代教师授权或撤销 consent。

新增管理能力必须扩展 daemon/core 的持久化命令、消费协议、幂等、状态优先级和审计契约，不能只增加 Portal 按钮。

## Portal 自有数据

Portal 可以新增以下表，不改变 daemon 六表：

- `portal_sessions`：Canvas user ID、profile email/name 与 Portal session；
- `portal_oauth_transactions`：一次性 Canvas Authorization Session及 10 分钟加密临时 credential；
- `portal_consents`：逐课教师选择与确认；唯一键为 `(teacher_email, course_id)`；
- `portal_admin_allowlist`：规范化 Canvas profile email 和启用状态；
- `portal_audit_events`：追加式管理操作记录，主体为 Canvas user ID 并带操作时 email 快照。

审计记录 actor email、action、target type/id、时间和最小脱敏 metadata；不得记录 token、DLQ payload 或学生 PII。Portal token 只写入 daemon 的 vault 信封格式，明文不得返回浏览器或写入日志。

## 并发与共享表写入

Portal 对共享 daemon 表的写入必须使用条件事务：读取并锁定预期行，只在状态仍符合操作前提时更新；不得覆盖 daemon 生成的 tenant、KB、data source、error 或其他资源映射。daemon 已改变状态时，Portal 返回冲突并要求刷新，不使用最后写入覆盖。
