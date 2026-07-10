# SJTU Knowledge Base 前端

基于 Solid、Vite 与 TypeScript 的知识库前端。项目使用 UnoCSS 处理原子化布局，Park UI + Panda CSS 承载可复用组件与设计令牌，Ky 负责 HTTP 请求。

## 运行环境

- Node.js `26.5.0`（允许范围：`>=26.5.0 <27`）
- pnpm `11.10.0`（允许范围：`>=11.10.0 <12`）

版本同时声明在 `package.json` 和 `.tool-versions`。请使用 pnpm；不要混用 npm 或 Yarn，以免改变锁文件与依赖树。

## 初始化

```bash
pnpm install --frozen-lockfile
pnpm run codegen
pnpm run hooks:install
```

`codegen` 会从 `panda.config.ts` 生成 `styled-system/`；该目录是构建产物，不提交到版本库。`hooks:install` 会启用 Git 钩子：提交前只检查暂存文件，推送前执行完整校验。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm run dev` | 启动开发服务器（监听所有网卡）；默认地址为 `http://localhost:5173`。 |
| `pnpm run build` | 先生成 Panda CSS，再构建生产包到 `dist/`。 |
| `pnpm run preview` | 本地预览已构建的生产包。 |
| `pnpm run codegen` | 重新生成 Panda CSS 的 `styled-system/`。修改 `panda.config.ts`、主题或 Park UI 组件后运行。 |
| `pnpm run format` | 使用 Biome 写入格式化结果。 |
| `pnpm run format:check` | 仅检查 Biome 格式。 |
| `pnpm run lint` | 运行 Biome 推荐规则。 |
| `pnpm run typecheck` | 运行 TypeScript 严格类型检查，不生成文件。 |
| `pnpm run test` | 单次执行 Vitest 测试。 |
| `pnpm run test:watch` | 以监听模式运行 Vitest。 |
| `pnpm run verify` | 依次执行代码生成、Biome 检查、类型检查、测试与生产构建。 |
| `pnpm run hooks:check` | 验证 Prek 配置并对所有文件运行 Prek。 |

## 工具链约定

### Solid 与路由

- 使用 `solid-js` 和 `@solidjs/router`；应用入口在 `src/main.tsx`，路由和 `@tanstack/solid-query` Provider 在 `src/app/App.tsx`。
- 测试使用 Vitest、JSDOM 与 `@solidjs/testing-library`，测试文件与被测模块同目录放置。

### UnoCSS、Park UI 与 Panda CSS

- `uno.config.ts` 启用 Wind 预设、指令与变体组转换器；`vite.config.ts` 已注册 UnoCSS Vite 插件，`src/main.tsx` 已导入 `virtual:uno.css` 与 Tailwind reset。
- Park UI 通过 `components.json` 配置为 Solid + Panda CSS。生成或维护的组件位于 `src/components/ui/`，主题令牌与 recipes 位于 `src/theme/`。
- Panda CSS 负责 Park UI 组件样式和设计令牌，UnoCSS 负责页面级原子类。新增 Park UI 组件或修改主题后必须运行 `pnpm run codegen`。

### Ky 与 API

- 统一使用 `src/lib/http.ts` 导出的 `api` 实例，不要在页面中直接创建 Ky 实例。
- 可选环境变量 `VITE_API_BASE_URL` 指向 API 服务根地址；省略时使用当前页面源站。示例：

  ```bash
  VITE_API_BASE_URL=https://api.example.com pnpm run dev
  ```

- 查询逻辑放在 feature 目录，使用 Solid Query 管理缓存、加载与错误状态。当前健康检查演示位于 `src/features/health/`。

### Biome、Prek 与 Lefthook

- Biome 是唯一的格式化与静态检查工具；不要再引入 ESLint 或 Prettier。配置在 `biome.json`。
- Prek 处理暂存文件：Biome 检查 TypeScript、JavaScript、JSON、CSS 与 Markdown，并执行 JSON/YAML/TOML、尾随空白、文件结尾、大文件和私钥检查。配置在 `prek.toml`。
- Lefthook 负责安装与触发 Git 钩子：`pre-commit` 运行 `pnpm exec prek run`，`pre-push` 运行 `pnpm run verify`。首次克隆后必须执行 `pnpm run hooks:install`。

## 提交前检查

提交前至少执行：

```bash
pnpm run codegen
pnpm run format:check
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm run build
```

在推送前可用单条命令复现 CI 级检查：

```bash
pnpm run verify
```
