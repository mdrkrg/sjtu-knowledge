## 仓库布局

- pnpm workspace（`pnpm@12.5.1`）；Node.js `engines` 为 `>=26.7.0 <27`，运行时由 `devEngines.runtime` 固定为 26.10.0，pnpm 脚本使用该运行时。
- 可部署应用：`apps/provisioning-web`（供给 Portal）、`apps/provisioning-daemon`（供给守护进程）。`apps/web` 已退役，不在 workspace 中。
- 共享包在 `packages/*`：`weknora-sdk`、`provisioning-core`、`frontend-utils`；`toolchain` 集中维护 workspace 共用的 TypeScript、Vitest 与 Biome 配置，工具版本由 `pnpm-workspace.yaml` Catalog 统一管理。
- `e2e`（`@sjtu-knowledge/e2e`）是 Playwright LTI 端到端工作区。
- 各工作区专属功能介绍、模块分层、脚本与约定见其 `AGENTS.md`：
  - `apps/web/AGENTS.md`
  - `apps/provisioning-web/AGENTS.md`
  - `apps/provisioning-daemon/AGENTS.md`
  - `packages/weknora-sdk/AGENTS.md`
  - `packages/provisioning-core/AGENTS.md`
  - `packages/frontend-utils/AGENTS.md`
  - `packages/toolchain/AGENTS.md`
  - `e2e/AGENTS.md`
- 不要在第二个应用消费前新增共享包。

## 代码约定

- TypeScript/TSX 一律 ESM（`"type": "module"`）。
- 遵循 SolidStart 文件路由与 server/client 模块边界；仅服务端逻辑放 `src/server`。
- 复用既有模式与依赖；无具体需求不加抽象或新包。
- 在 `apps/web` 与 `apps/provisioning-web` 的说明文案中引用真实 UI 控件时，使用 ICU Rich Text `<control>控件名称</control>`，标签内容保留界面原文，并通过 `RichMessage` 渲染为可随整段文本复制、采用纯展示语义的 Control Pill。
- 改动保持最小；不手改生成物（`.output`、`styled-system`、`dist`、`drizzle/meta`）与 `data` 下本地数据库文件。
- 不提交密钥；本地配置复制对应 `.env.example` 为 `.env`。

## 格式化与 lint

- Biome 为准：2 空格缩进、100 列、双引号、分号、尾逗号；推荐规则生效。
- 未使用 import/变量为 error；`console` 为 warning，非必要不用。
- import 排序交给 Biome，不手工维护。
- `just fix` 一键修复。

## 验证

- 行为改动先跑最窄相关测试。
- TS 改动后跑 `pnpm typecheck`。
- 运行预计稳定的 just 验证时使用 `just --quiet <recipe>`，失败后才以非 quiet 重跑。
- 迭代时跑 `just check`：仅对 `origin/main` 变更的工作区及其依赖，不带覆盖率与生产构建。
- 单独完整验证一个工作区及其依赖时，跑 `just verify <workspace-package-name>`。
- 完成前跑 `just verify`：全工作区完整门禁。
- LTI 入口、handoff、roster、provisioning 改动跑 `just test-e2e`（不在 `just verify` 内）。

## 参考

- 文档索引：`docs/README.md`。
- 领域术语：`CONTEXT.md`。
