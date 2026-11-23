# apps/web: 知识库 Web 应用

> 状态：已过时。学生端 Web 入口改为原生 WeKnora 前端

面向师生的知识库前端与同源后端：SolidStart SSR，提供聊天问答、知识检索与引用高亮、
文件上传与管理、会话与 Workspace 管理。后端以 PostgreSQL（Drizzle）持久化，经
`@sjtu-knowledge/weknora-sdk` 调用 WeKnora，并接入 LTI 免登。

## 模块分层与职责

- `src/routes`：SolidStart 文件路由；`src/routes/api/*` 为同源 REST/SSE
  （`auth/lti`、`auth/oauth`、`config`、`documents`、`knowledge-bases`、`sessions`、`workspaces`）。
- `src/server`：仅服务端逻辑
  - `chat`：检索、查询理解、流式生成、引用解析。
  - `sessions`、`documents`、`cards`、`weknora`、`auth`、`db`。
- `src/features`：客户端功能模块（`workspace/` 控制器与组件、`auth/`）。
- `src/components`、`src/pages`、`src/shared`、`src/lib`、`src/middleware`、`src/theme`、`src/styles`。
- `panda.config.ts` + `styled-system`（生成）、`uno.config.ts`：样式。
- `drizzle/`：数据库迁移，生成后提交。

## 专属脚本（`pnpm --filter @sjtu-knowledge/web run <script>`）

- `dev` / `build` / `start`：开发、构建、启动。
- `codegen` / `cssgen`：Panda 代码与样式生成。
- `db:generate` / `db:migrate`：Drizzle 迁移生成与执行。
- `test`（=`test:hermetic`）：Hermetic 门禁，禁止任何进程外连接。
- `test:db` / `test:browser` / `test:stream-recovery`：本地环境测试；`test:local` 串联三者。
- `test:coverage` / `typecheck` / `lint` / `format`。

## 约定

- 服务端逻辑只放 `src/server`；浏览器代码不得引入。
- 浏览器应用 URL 与服务端重定向必须使用 base-aware helper；Biome 插件禁止手写根绝对应用 URL。
- `styled-system` 由 `codegen`/`cssgen` 生成，改 Panda 配置或源样式后重新生成，不手改。
- 富文本文案使用 `src/components/ui/rich-message.tsx`，`<control>` 渲染为 `ControlPill`。
- Uno reset 放在 `layer(reset)`，由 Panda utilities 与 recipes 提供组件样式。
- 测试分层：Hermetic 为默认门禁；Database/Browser/Stream Recovery 按需本地运行；`test:db:ci` 仅 CI 使用。
- 环境变量见 `apps/web/.env.example`；LTI handoff 另需 `LTI_HANDOFF_SHARED_SECRET` 与只读
  `PROVISIONING_DATABASE_URL`，未设 shared secret 时关闭 LTI 入口。
- 相关文档：`docs/auth/lti-handoff-design.md`；Web 功能规格见 `docs/web/`（索引 `docs/README.md`）。
