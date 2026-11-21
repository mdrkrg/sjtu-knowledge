# daemon watch 独占 DLQ 重放

## 背景

- 原规格把 Portal 定义为数据库控制面：初始供给失败由人工经现有 daemon 操作恢复，Portal 对 DLQ 只读，watch 不消费 DLQ。
- 结果是除手工 CLI 外没有任何组件推进重放：失败条目永远停在原地，重试预算与退避形同虚设；watch 模式下尤其明显。
- watch 已具备安全接管的条件：poll / sweep / dlq 各自单飞，abort 可捕获时等待 in-flight tick（硬杀边界见 `known-gaps` #3），claim / release 成对且同行争用不消费重试预算。
- 教师重新授权只刷新 Canvas 凭证并把 grant 从 `error` 置回 `pending`，由 daemon 常规轮询按既有幂等步骤续跑；它不删除也不消费 DLQ 条目。

## 决策

- daemon 的 watch 循环按 `DLQ_REPLAY_INTERVAL_MS`（默认 5 分钟）独占 DLQ 重放：到期条目整管线重放或经成员处理路径重试，失败按指数退避，预算耗尽或不可重放时 park 等待人工。
- 重放与 poll tick 仍可并发起跑，但同一课程行的互斥交给 claim 语义：`claimById` 命中他人持有时不改 `retries` / `next_retry_at`，下一轮自然重来。
- Portal 对 DLQ 保持只读：不调度、不执行、不声称已重放，管理员诊断只展示条目与 park 状态；park 处置仍由运维在 Portal 之外按 playbook 进行。
- 一次成功重放会以本轮起点为界退役同课程更早的 provisioning 条目，避免陈旧条目覆盖已完成的映射。

## Considered Options

- **Portal 调度或执行 DLQ 重放**——否决。Portal 不持有 WeKnora 平台凭证，执行边界在 daemon；统一课程中心规格已删除 Portal 的 DLQ 控制面。
- **维持仅手工 CLI 重放**——否决。集成测试与试点没有人力持续盯条目，重试永不自动推进。
- **教师重新授权隐式承担重放**——否决。它只覆盖凭证失效类 `error`，基础设施与 `persist_*` 失败的条目无人推进，且 Portal 无法标记旧条目成功。

## Consequences

- 基础设施类失败由 watch 周期重放自动收敛，达重试上限后 park；自动恢复闭环不再依赖人工触发。
- `persist_*` 重放不再重复创建外部资源：管线按通用 `external_id` 精确 find-or-create（ADR 0010），补写映射并续跑。
- 升级前入队、现已无重放 handler 的管理操作条目（`pause_datasource` / `delete_workspace` / `remove_teacher_member`）会 park 为 `unreplayable:`；实际状态由实体收敛循环接管，处置语义见 recovery-playbook。
- park 条目仍是人工终态：watch 只把它们移出重试窗口，不提供自动清理。
- ADR 0002 中「初始失败仅人工恢复」与「watch 行为不变」的表述就此被部分取代，本文与 ADR 0010 共同构成现行语义。
