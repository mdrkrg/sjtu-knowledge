# apps/provisioning-web: 课程供给 Portal

浏览器端的课程供给门户，独立于供给守护进程运行：教师用 Canvas 授权课程并在统一课程中心
管理同步与暂停，管理员做治理与故障诊断。与 `provisioning-daemon` 共享同一 Provisioning
PostgreSQL 与 token vault key；Portal 是数据库控制与只读展示面，不执行供给。

## 模块分层与职责

- `src/routes`：文件路由
  - `courses/`：教师统一课程中心；`admin/`：管理员课程视图。
  - `api/auth/`（Canvas OAuth 凭证采集）、`api/lti/`（自建 LTI 1.3 登录）、`api/authorize/`、`api/courses/`、`api/admin/`。
- `src/server`：`auth`（含 `lti/`）、`canvas`、`db`、`provisioning`、`logger`、`request-logging`、`roster-query`、`test-support`。
- `src/components`、`src/shared`、`src/middleware`；`panda.config.ts` + `styled-system`（生成）。

## 专属脚本（`pnpm --filter @sjtu-knowledge/provisioning-web run <script>`）

- `dev` / `build` / `start`：开发、构建、启动。
- `codegen` / `cssgen`：Panda 生成。
- `typecheck` / `test` / `test:watch` / `check` / `verify`。

## 约定

- 数据库 schema 由 `packages/provisioning-core` 拥有；Portal 不持有迁移，`DATABASE_URL` 必须与 daemon 一致。
- 必须与 daemon 使用同一 `VAULT_ENCRYPTION_KEY`，否则共享凭证无法解密。
- 写操作以 `APP_PUBLIC_ORIGIN` 校验 Origin，不匹配或缺省 403。
- 自建 LTI 需要 `CANVAS_LTI_*` 四项齐备才启用 `/api/lti/*`；登录唯一来自 LTI launch，Canvas OAuth 降级为凭证采集（callback 只绑定到既有会话，仅完全无 cookie 时建顶层逃逸会话）。
- 环境变量见 `apps/provisioning-web/.env.example`；`OPS_EMAIL_WHITELIST` 为新部署首个管理员。
- 相关决策与文档：`docs/adr/0001-independent-provisioning-portal.md`、0002、0004、0009；`docs/provisioning-service/`、`docs/auth/portal-lti-launch-design.md`。
