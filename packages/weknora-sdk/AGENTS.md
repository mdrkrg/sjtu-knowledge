# packages/weknora-sdk: WeKnora TypeScript SDK

面向本项目业务需求的 WeKnora SDK：

- 认证与 Token 刷新
- Workspace/Tenant 生命周期与成员 RBAC
- Shared Space
- 知识搜索
- 知识库/文件/标签/Chunk 管理
- DataSource 查找与同步

默认调用 `/api/v1`，支持 `X-API-Key` 与 Bearer Token。

## 模块分层与职责

- 按 API 资源分文件：`auth.ts`、`workspaces.ts`、`tenants.ts`、`shared-spaces.ts`、
  `knowledge-bases.ts`、`knowledge.ts`、`search.ts`、`data-sources.ts`、`system.ts`。
- `http.ts`：请求、错误与认证刷新基础设施；`types.ts`：共享类型；`index.ts`：客户端聚合与导出。
- 内部规格：`docs/auth-spec.md`（认证与错误语义）。

## 专属脚本（`pnpm --filter @sjtu-knowledge/weknora-sdk run <script>`）

- `build`：`tsc -p tsconfig.build.json`，产物在 `dist/`。
- `typecheck` / `test` / `test:coverage` / `test:watch`。
- `check` / `verify` / `clean` / `lint` / `format`。

## 约定

- 纯库，不依赖 DOM 或 Node 运行时全局；测试为 Hermetic（禁止进程外连接）。
- 变更后运行 `build` 产出 `dist/`；消费方通过 workspace 依赖使用。
- 认证跳过列表、刷新与错误分类以 `docs/auth-spec.md` 为准；使用指南见 `docs/weknora/auth-guide.md`。
- 上游 WeKnora API 文档引用写完整 URL，不写本地 `docs/...` 伪路径。
