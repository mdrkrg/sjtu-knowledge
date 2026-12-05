# provisioning-daemon

自动化的课程开通守护进程：消费教师授权后产生的 pending grant，在 WeKnora 创建
知识库与数据源，并从 Canvas 同步课程名单。可重放的供给与成员操作失败后进入 DLQ
退避重试；课程管理副作用（暂停 / 恢复同步 / 凭证推送 / 删除 / 撤销）由实体上的
有界重试收敛，耗尽后停止并等待人工（`MANAGEMENT_MAX_ATTEMPTS` 等）。

配置见 `.env.example`（复制为 `.env` 后由 `main.ts` 自动加载），所有命令都可运行：

```sh
pnpm --filter @sjtu-knowledge/provisioning-daemon cli [--mode prod|dev] [--dry-run] <subcommand> [args]
```

CLI 默认为 **prod**；显式 `--mode dev` 才选择 dev。`--mode` 与 `--dry-run` 位于子命令前，
顺序不限；非法调用在加载配置和依赖前以状态码 1 退出。

| 命令 | mode | `--dry-run` |
| --- | --- | --- |
| `watch` | prod / dev | — |
| `provision-pending`、`roster-sweep`、`dlq-replay` | prod / dev | 支持 |
| `retention-cleanup [--loop]` | prod / dev | 仅单次模式 |
| `poll-once` | dev | 支持 |
| `bootstrap-canvas`、交互式 `grant` | dev | 支持 |

`dev` 脚本等价于 `cli --mode dev watch`。mode 控制命令范围；数据库与上游目标来自配置，
Portal 沙箱另以固定目标和更窄的白名单隔离环境。

## 命令

### `watch`: 启动守护进程

守护进程主循环。启动后立即执行一轮开通，名单同步与 DLQ 重放待首轮开通结束后才启动；之后每 30s 消费待开通的 grant（`PROVISION_POLL_INTERVAL_MS`）并收敛课程管理命令，每 6h 同步一次全部课程名单（`ROSTER_SWEEP_INTERVAL_HOURS`），每 5 分钟重放到期 DLQ 条目（`DLQ_REPLAY_INTERVAL_MS`）。轮次之间不重叠，单轮失败只记录日志、不影响循环；`HEALTH_PORT`（默认 8080）上提供 `GET /healthz` 存活探针；SIGINT/SIGTERM 停止调度并等待正在执行的轮次结束后退出。

### `poll-once`: 单次管理收敛与开通

单次执行 watch 的 poll：先收敛暂停、撤销、删除、同步请求与凭证推送，再处理 pending grant；
范围不含名单 sweep 和 DLQ 重放。仅 dev 可用并支持 `--dry-run`；避免与同库的 watch 或其他 CLI
并行。退出码 0 表示轮次完成，课程结果以 grant / DLQ 为准。

### `provision-pending`: 单次开通

处理所有 pending 的 grant：按 `external_id` 查找或创建 WeKnora 工作区、知识库和数据源，写入凭据、开通成员，逐步回写进度；失败步骤进入 DLQ。一个 WeKnora 只对接一个 Canvas 实例；先升级 WeKnora，再切换 daemon。

工作区和知识库的名称采用教学班名称；名称缺失时依次回退到课程代码、`Canvas 课程 <courseId>`。工作区名和知识库名分别限制为 80、120 个 UTF-16 单元，超长时以省略号截断且保持 Unicode 码点完整。二者的描述包含 SIS 课程 ID、Canvas 课程 ID、课程代码和学期。

数据源采用知识库的命名规则，WeKnora 同步时用数据源名称生成知识标签。daemon 在创建资源时写入名称；复用已有映射或按 `external_id` 找回资源时保留其当前名称。

### `roster-sweep`: 单次名单同步

对所有 active 的 grant 拉取 Canvas 课程名单（学生与教师），在 WeKnora 中同步成员（新学生开通、离课学生移除、离开的教师触发重授权）；调用返回 401 时自动刷新 token 并重试一次，仍失败则标记 `reauthorize`；返回 403（scope 或权限不足，刷新无法修复）直接标记 `reauthorize`。

### `dlq-replay`: 单次 DLQ 重放

按指数退避（`DLQ_BASE_BACKOFF_MS`）重试失败操作；超过 `DLQ_MAX_RETRIES` 次或不可重放时被 park，标记 `retry cap reached` / `unreplayable`，等待人工处置。`persist_*` 重放按 `external_id` 找回资源并补写映射，不受改名影响。`watch` 按 `DLQ_REPLAY_INTERVAL_MS` 自动运行相同逻辑。park 的处置窗口：

- `next_retry_at` 推后固定 365 天（不随保留期变化）；
- 默认保留期 `DLQ_RETENTION_DAYS=365` 下，条目在 resurface 前被 `retention-cleanup` 清除；
- 保留期调到 365 天以上时，条目会先 resurface 再被 park（marker 不叠加）。

### `retention-cleanup [--loop]`: 保留期清理

按保留期删除数据（PII 清理与日志/队列控制），watch 不运行该命令。默认只跑一轮，由编排侧定时调度；`--loop` 由 daemon 自行调度：启动即跑一轮，之后每轮结束等待 `RETENTION_CLEANUP_INTERVAL_SECONDS`（默认 86400 秒），轮次不重叠，单轮失败只记录日志、不退出循环，并在 `HEALTH_PORT`（默认 8080）的 `GET /healthz` 上暴露——最近一轮失败后返回 503，下一轮成功恢复 200。compose 的 `provisioning-retention` 服务运行该循环。

| 表 | 删除条件 | 保留期变量 | 默认 |
|---|---|---|---|
| `enrollments` | `status='left'` 且 `updated_at` 超期 | `ENROLLMENT_LEFT_RETENTION_DAYS` | 30 |
| `roster_sync_log` | `run_at` 超期 | `ROSTER_LOG_RETENTION_DAYS` | 90 |
| `content_sync_log` | `observed_at` 超期（复用名单日志保留期） | `ROSTER_LOG_RETENTION_DAYS` | 90 |
| `dlq` | `created_at` 超期（条目年龄硬上限，parked 条目同样受限） | `DLQ_RETENTION_DAYS` | 365 |
| `tokens` | 教师无任何非 archived/purged 课程关系且最后一次课程事件超期 | `TOKEN_RETENTION_DAYS` | 90 |

`grants` 行作为 WeKnora 资源映射账本永不清除。

### `--dry-run`: 只读预演

用法为 `cli --dry-run <subcommand>`；dev 命令增加 `--mode dev`。预演执行完整判断流程，
将 WeKnora 写入、数据库写入和 Canvas 凭证刷新替换为 `[dry-run]` 追踪行。正常完成返回 0，参数、
配置或执行异常返回 1；roster-sweep 仍发起只读 Canvas 请求以保持判断一致。

`grant` 与 `bootstrap-canvas` 也支持 `--dry-run`：grant 打印授权链接与将要记录的 grant 计划，不等待
授权码；bootstrap-canvas 只校验 spec 并打印将要确保的资源数量，不需要 `CANVAS_ADMIN_TOKEN`。

### `grant <courseId> <teacherEmail>`: 交互式授权

仅 `--mode dev` 可用，开发期替代门户的授权回调：终端打印授权链接，教师在浏览器中完成授权后把 Canvas 页面显示的授权码粘贴回终端；daemon 用授权码换取 access/refresh token，经 vault 加密后记为 pending grant。授权码一次性、十分钟内有效。

### `bootstrap-canvas <spec-file.json>`: 开发夹具工具

仅 `--mode dev` 可用，按 spec 创建/复用 Canvas term、用户、课程与选课记录，需要 `CANVAS_ADMIN_TOKEN`。详见 [docs/bootstrap-canvas.md](docs/bootstrap-canvas.md)。

## 配置

### 存储后端

`STORAGE=postgres`（默认）使用 `packages/provisioning-core` 的共享 PostgreSQL schema 与迁移：

```sh
# 一次性的表结构准备（复用共享包，先构建后迁移）
pnpm --filter @sjtu-knowledge/provisioning-core run build
pnpm --filter @sjtu-knowledge/provisioning-daemon run db:migrate
```

上面的 daemon 脚本从本目录的 `.env` 读取 `DATABASE_URL`，保证迁移与守护进程连的是同一个库；
独立运行共享包的 `db:migrate` 时需显式传入 `DATABASE_URL`（或设置 `ENV_FILE`）。

`STORAGE=memory` 为内存后端（重启即失）。

### WeKnora 平台 API Key

`WEKNORA_PLATFORM_API_KEY` 是 daemon 服务端控制面凭证，须具备六项能力：

- `system_tenants_manage` 管理空间（平台控制面）
- `system_users_manage` 创建用户
- `manage_members` 管理成员
- `manage_kbs` 管理知识库
- `manage_datasources` 管理数据源
- `retrieve` 查找知识库（`manage_kbs` 不含读取，缺失时返回 403）

创建、保存与轮换流程见 [api-reference](/docs/provisioning-service/api-reference.md#平台-api-key-创建与轮换)。

### 知识库模型

新建课程知识库须设置 `WEKNORA_KB_EMBEDDING_MODEL_ID` 和 `WEKNORA_KB_SUMMARY_MODEL_ID`。

创建知识库前校验，失败将课程标记为 `error` 并以 `create_knowledge_base` 步骤进入 DLQ，不发送建库请求。补齐配置并重启 daemon 后由现有 DLQ 重放恢复；已达到重试上限的条目须按恢复手册人工处置。

请在部署时确认这两个模型存在、类型正确且可供目标空间使用。若找回的知识库缺少模型配置，请先在 WeKnora 中补全，再重试开通。

Web 查询理解由 WeKnora 按当前空间的默认 KnowledgeQA 模型配置选模，不使用上述 KB 模型配置。两者可以指向同一个模型，但需分别配置。

WeKnora 原生 SPA 的**快速问答**还需要独立的智能体模型绑定，daemon 不负责写入。部署默认模型与智能体模板的配置见 [LTI 部署指南](../../docs/auth/lti-deployment-guide.md#配置课程知识库与快速问答模型)。
