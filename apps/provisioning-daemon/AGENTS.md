# apps/provisioning-daemon: 课程供给守护进程

自动化的课程开通守护进程：消费教师授权产生的 pending grant，在 WeKnora 创建租户、
知识库、数据源并写入凭证，按 Canvas 名单收敛成员资格。可重放失败经 DLQ 退避重试；
课程管理副作用由实体字段做有界重试，耗尽后等待人工。

## 模块分层与职责

- `main.ts` / `cli.ts` / `watch.ts`：入口、子命令与主循环。
- `pipeline/`（`provision.ts`、`steps.ts`、`course-labels.ts`）、`grant.ts`：供给管线、工作区/知识库显示命名与授权消费。
- `roster/sweep.ts`：名单同步与收敛。
- `dlq/`：DLQ 重放；`course-management.ts`：管理副作用实体重试。
- `tokens/refresh.ts`、`canvas.ts`、`canvas-refs.ts`（Canvas 引用回填）、`canvas/`（bootstrap 管理客户端）、`vault.ts`、`cleanup/`、`health.ts`、`config.ts`、`logger.ts`。
- `server/`：Canvas/WeKnora HTTP 客户端、trace 与后端抽象。

## 专属脚本（`pnpm --filter @sjtu-knowledge/provisioning-daemon run <script>`）

- `cli [--mode prod|dev] [--dry-run] <subcommand>`：默认 prod；`dev` 等价 `cli --mode dev watch`。
- `db:migrate`：调用 `provisioning-core` 构建产物执行迁移。
- `typecheck` / `test` / `test:watch` / `check` / `verify`。

## 约定

- 运行或迁移前先构建 `provisioning-core`（`pnpm --filter @sjtu-knowledge/provisioning-core run build`）。
- `cli.ts` 集中声明 mode / dry-run 并在加载环境与依赖前校验 argv；`poll-once`、
  `bootstrap-canvas`、交互式 `grant` 仅 dev 可用。mode 控制命令范围，沙箱配置与白名单隔离目标。
- watch 启动即执行一轮开通，首轮结束后再启动名单同步与 DLQ 重放的立即轮，之后按
  `PROVISION_POLL_INTERVAL_MS` / `ROSTER_SWEEP_INTERVAL_HOURS` / `DLQ_REPLAY_INTERVAL_MS` 调度；
  轮次不重叠，单轮失败只记日志、不中断循环。
- 供给按 `external_id` 查找或创建资源（ADR 0010）；管理副作用重试归属实体行（ADR 0005）；DLQ 重放由 watch 独占（ADR 0007）。
- 与 `provisioning-web` 共享同一 `DATABASE_URL` 与 `VAULT_ENCRYPTION_KEY`。
- 环境变量见 `apps/provisioning-daemon/.env.example`；子命令与重试参数详见 `README.md`。
- 运维手册：`docs/provisioning-service/recovery-playbook.md`。
