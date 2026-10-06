# e2e — LTI 端到端与本地假上游

Playwright 工作区，覆盖 Canvas LTI 免登与 provisioning 链路：web handoff、Portal 自建 LTI、
教师供给、名单同步、watch/DLQ 与保留清理。另提供本地 Web 假上游入口（`dev/`），
让开发者无需真实上游即可调试 Web。

## 模块分层与职责

- `specs/`：LTI rig 端到端用例；`specs-smoke/`：fake 与 harness 契约。
- `harness/`：rig 编排、fake 控制、seed（`apps`、`container`、`db`、`daemon`、`config` 等）。
- `fakes/`：fake WeKnora 与 fake Canvas。
- `dev/`：本地 Web 调试入口；独立持久化库，不删库。
- `CASES.md`：用例速览与运行矩阵。

## 专属脚本（`pnpm --filter @sjtu-knowledge/e2e run <script>`）

- `test`：全 rig；`test:images`：预构建镜像子集。
- `test:fakes`：fake 与 harness 契约，无需 Compose。
- `dev:web`：开发者本地调试（根目录 `just dev-web-fake`）；独立持久化数据库，HTTP 仅监听回环地址。
- `browsers:install`：安装 Chromium；`typecheck` / `check` / `verify`。

## 约定

- 首次运行 `just e2e-browsers` 安装 Chromium。
- `just test-e2e` 只跑 LTI rig。Compose 优先 Docker，回退 Podman。
  Provider 覆盖：LTI 用 `LTI_E2E_COMPOSE_COMMAND`，Web 用 `WEB_FAKE_COMPOSE_COMMAND`。
- 端口由 `LTI_E2E_PORT_BASE`（默认 `4300`）派生：web 4300、portal 4301、fake WeKnora 4302、fake Canvas 4303、daemon health 4304；占用时抬升，否则报端口冲突。
- LTI rig 每次 drop 并重建 `sjtu_knowledge_e2e`、`provisioning_e2e` 后迁移。
- image 模式只跑 `playwright.images.config.ts` 子集，细节见 `CASES.md`。
