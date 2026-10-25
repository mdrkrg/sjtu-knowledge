# e2e — LTI 端到端与本地假上游

Playwright 工作区，覆盖 Canvas LTI 免登与 provisioning 链路：web handoff、Portal 自建 LTI、
教师供给、名单同步、watch/DLQ 与保留清理。另提供本地 Web 假上游入口（`dev/`），
让开发者无需真实上游即可调试 Web / Portal。

## 模块分层与职责

- `specs/`：LTI rig 端到端用例；`specs-smoke/`：fake 与 harness 契约。
- `specs-dev-portal/`：Portal 沙箱真实浏览器与持久化生命周期；不调用 LTI rig setup。
- `harness/`：rig 编排、fake 控制、seed（`apps`、`container`、`db`、`daemon`、`config` 等）。
- `fakes/`：fake WeKnora 与 fake Canvas。
- `dev/`：本地 Web / Portal 调试入口；独立持久化库，不删库；操作与限制见 `dev/README.md`。
- `dev/portal-ui/`：浏览器端 Solid + Vite 控制台，独立 TS 配置且不导入生产 Portal；
  `portal-protocol.ts` 定义动作/状态与命令白名单，控制服务负责最终校验。
- `CASES.md`：用例速览与运行矩阵。

## 专属脚本（`pnpm --filter @sjtu-knowledge/e2e run <script>`）

- `test`：全 rig，并固定附带 `/web/` + `/provisioning/` 生产构建/共享 origin 冒烟；`LTI_E2E_SUBPATH=1` 时同一套 LTI 用例也挂到这两个子路径下；`test:images`：预构建镜像子集。
- `test:fakes`：fake 与 harness 契约，无需 Compose。
- `dev:web`：开发者本地调试（根目录 `just dev-web-fake`）；独立持久化数据库，HTTP 仅监听回环地址。
- `dev:portal`：独立控制台（`just dev-portal-fake`），真实 Portal + 两种 fake + 白名单 daemon CLI。
- `build:portal-ui`：控制台客户端构建检查，产物在 `dist/portal-ui`；包含在 verify，不是部署入口。
- `test:portal-dev`：沙箱浏览器集成（`just test-portal-fake`）；不在 verify / LTI rig 内。
- `browsers:install`：安装 Chromium；`typecheck` / `check` / `verify`。

## 约定

- 首次运行 `just e2e-browsers` 安装 Chromium。
- `just test-e2e` 只跑 LTI rig。Compose 优先 Docker，回退 Podman。
  Provider 覆盖：LTI 用 `LTI_E2E_COMPOSE_COMMAND`，Web 用 `WEB_FAKE_COMPOSE_COMMAND`。
- Portal 沙箱的端口与生命周期见 `dev/README.md`。CLI 操作作用于全沙箱；执行器固定使用
  `--mode dev` 和服务端白名单，目标隔离由固定配置负责。状态图鉴仅开放布局查看。
- Portal 集成测试独占 project `sjtu-portal-sandbox-test` / HTTP 4700–4703 / PG 5547；
  显式 reset 测试世界，不复用手动开发卷。
- `dev:portal` 启动器/控制服务用原生 Node strip-only TypeScript：运行时 import 必须带扩展名，不使用 parameter properties 等需转译的语法。
  `portal-ui` 由同端口的无 HMR Vite middleware 转译；不加载环境文件、暴露环境变量或导入生产
  Portal。UI 修改后刷新页面；服务端重启需确认 reset。
- 沙箱 HTTP 仅绑定回环地址且不开放 CORS；控制端校验 Host / Origin / 会话，Vite 限定文件范围，
  fake 的 `__test` 控制使用内部随机令牌。
- 端口由 `LTI_E2E_PORT_BASE`（默认 `4300`）派生：web 4300、portal 4301、fake WeKnora 4302、fake Canvas 4303、daemon health 4304；占用时抬升，否则报端口冲突。
- LTI rig 每次 drop 并重建 `sjtu_knowledge_e2e`、`provisioning_e2e` 后迁移。
- image 模式只跑 `playwright.images.config.ts` 子集，细节见 `CASES.md`。
