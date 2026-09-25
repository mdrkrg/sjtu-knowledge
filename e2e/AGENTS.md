# e2e — LTI 端到端测试

Playwright 工作区，覆盖 Canvas LTI 免登与 provisioning 链路：web handoff、Portal 自建 LTI、
教师供给、名单同步、watch/DLQ 与保留清理。

## 模块分层与职责

- `specs/`：全 rig 端到端用例；`specs-smoke/`：仅 fake 契约。
- `harness/`：rig 编排、fake 控制、seed（`apps`、`container`、`db`、`daemon`、`config` 等）。
- `fakes/`：fake WeKnora 与 fake Canvas。
- `CASES.md`：用例速览与运行矩阵。

## 专属脚本（`pnpm --filter @sjtu-knowledge/e2e run <script>`）

- `test`：全 rig；`test:images`：预构建镜像子集。
- `test:fakes`：仅 fake 契约，无需 compose。
- `browsers:install`：安装 Chromium；`typecheck` / `check` / `verify`。

## 约定

- 首次运行 `just e2e-browsers` 安装 Chromium。
- `just test-e2e` 自带 test compose（Postgres + fakes + 真 web dev server）；优先 `docker compose`，回退 `podman compose`，`LTI_E2E_COMPOSE_COMMAND` 可指定其他 provider。
- 端口由 `LTI_E2E_PORT_BASE`（默认 `4300`）派生：web 4300、portal 4301、fake WeKnora 4302、fake Canvas 4303、daemon health 4304；占用时抬升，否则报端口冲突。
- 每次运行 drop 并重建 `sjtu_knowledge_e2e`、`provisioning_e2e` 后迁移。
- image 模式只跑 `playwright.images.config.ts` 子集，细节见 `CASES.md`。
