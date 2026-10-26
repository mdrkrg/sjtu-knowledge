# apps/provisioning-web: 课程供给 Portal

浏览器端的课程供给门户，独立于供给守护进程运行：教师用 Canvas 授权课程并在统一课程中心
管理同步与暂停，管理员做治理与故障诊断。与 `provisioning-daemon` 共享同一 Provisioning
PostgreSQL 与 token vault key；Portal 是数据库控制与只读展示面，不执行供给。

## 模块分层与职责

- `src/routes`：文件路由
  - `courses/`：教师统一课程中心；`admin/`：管理员课程视图。
  - `api/auth/`（Canvas OAuth 凭证采集）、`api/lti/`（自建 LTI 1.3 登录）、`api/authorize/`、`api/courses/`、`api/admin/`。
- `src/server`：`auth`（含 `lti/`）、`canvas`、`db`、`provisioning`、`logger`、`request-logging`、`roster-query`、`test-support`。
- `src/features/guide`：卡片状态驱动的操作说明、账户连接帮助及可选独立示例；播放器和 fixture 只驻留内存，不调用真实操作或资源加载器；产品规格见其 `README.md`。
- `src/components`、`src/shared`、`src/middleware`；`src/styles` 为 Panda 页面样式、recipes 和 document base；`styled-system` 为生成物。

## 专属脚本（`pnpm --filter @sjtu-knowledge/provisioning-web run <script>`）

- `dev` / `build` / `start`：开发、构建、启动；dev/build 自动生成 Panda API，PostCSS 提取 CSS。
- `codegen`：生成 Panda API；`cssgen`：按需导出独立 CSS 供检查；生成物不手改。
- `typecheck` / `test` / `test:watch` / `check` / `verify`。

## 约定

- 样式使用 Panda：tokens 集中在 `panda.config.ts`，Button/Badge/Alert 用 recipes，页面通过 `css.raw` + `css` 组合。组件通过 `css` 属性扩展，utilities layer 覆盖 recipes；不要再叠加手写 class/style。
- 浏览器应用 URL 与服务端重定向必须使用 base-aware helper；Biome 插件禁止手写根绝对应用 URL。
- 富文本文案使用 `src/components/rich-message.tsx`，`<control>` 渲染为 `ControlPill`，`<status>` 渲染为状态 Badge。
- guide 的动态几何仅通过 CSS 变量传入坐标与视口尺寸；其他样式仍用 Panda，不将业务组件绑定到教程步骤。
- `src/styles.css` 仅为 CSS layer 入口；document base 与减少运动规则也由 Panda 管理。独立 LTI 错误 HTML 保持自包含静态 CSS；保留 Park CLI 与 `components.json` 骨架，预制组件按需引入，不复制主应用整套主题。
- 数据库 schema 由 `packages/provisioning-core` 拥有；Portal 不持有迁移，`DATABASE_URL` 必须与 daemon 一致。
- 必须与 daemon 使用同一 `VAULT_ENCRYPTION_KEY`，否则共享凭证无法解密。
- 写操作以 `APP_PUBLIC_ORIGIN` 校验 Origin，不匹配或缺省 403。
- 自建 LTI 需要 `CANVAS_LTI_*` 四项齐备才启用 `/api/lti/*`；登录唯一来自 LTI launch，Canvas OAuth 降级为凭证采集（callback 只绑定到既有会话，仅完全无 cookie 时建顶层逃逸会话）。
- 环境变量见 `apps/provisioning-web/.env.example`；`OPS_EMAIL_WHITELIST` 为新部署首个管理员。
- 相关决策与文档：`docs/adr/0001-independent-provisioning-portal.md`、0002、0004、0009；`docs/provisioning-service/`、`docs/auth/portal-lti-launch-design.md`。
