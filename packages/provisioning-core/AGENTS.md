# packages/provisioning-core: 供给领域共享库

被 `apps/provisioning-web` 与 `apps/provisioning-daemon` 共用的供给领域库：

- Drizzle schema 与 迁移
- Repository 接口与 PostgreSQL 实现
- token vault
- Canvas 客户端与 OAuth
- 状态与错误常量

数据库结构的唯一所有者。

## 模块分层与职责

- `db/schema.ts`：Drizzle schema；`db/postgres-repositories.ts`：Repository 实现。
- `db/migrate.ts` + `db/migrate-cli.ts`：迁移执行与 CLI。
- `repositories.ts`：接口与失败/重试字段映射；`types.ts`、`status.ts`、`errors.ts`。
- `vault.ts`：凭证加解密；`canvas.ts`、`canvas-oauth.ts`：Canvas 访问与 OAuth。
- `drizzle/`：迁移 SQL 与 `meta`（`db:generate` 生成，随代码提交）。

## 专属脚本（`pnpm --filter @sjtu-knowledge/provisioning-core run <script>`）

- `build`：产出 `dist/`；`db:migrate` 由消费方指向该产物运行。
- `db:generate`：根据 `schema.ts` 生成迁移。
- `typecheck` / `test` / `test:watch` / `check` / `verify` / `clean` / `lint` / `format`。

## 约定

- 迁移由本包独占；Portal 与 daemon 不各自持有迁移。
- `schema.ts` 变更后运行 `db:generate`，schema 与 `drizzle/` 迁移必须同步提交。
- 被两个后端共用，跨切面字段映射集中在 `repositories.ts`，改动需由契约测试锁定。
- 运行迁移前先 `build`（daemon 的 `db:migrate` 指向 `dist/db/migrate-cli.js`）。
- 相关文档：`docs/provisioning-service/db-schema.md`。
