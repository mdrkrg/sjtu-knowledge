# packages/toolchain: 共享开发工具配置

集中维护 workspace 的 TypeScript、Vitest 与 Biome 基础配置；工具版本由根目录 `pnpm-workspace.yaml` 的 Catalog 统一管理，消费方仍直接声明自己执行的工具依赖

## 模块

- `typescript/`：按 `base`、`library`、`node`、`solid` 与 `library-build` 分层的 TSConfig
- `vite/`：Web 与 Portal 共用的应用源码和生成样式 alias 构造器
- `vitest/`：Node 与浏览器测试共享配置，通过 `mergeConfig` 与消费方配置合并
- `biome/`：格式化、lint 和 import 整理的仓库通用规则

## 约定

- 只收纳至少被两个 workspace 使用的稳定规则，不加入单应用配置
- TypeScript 的 `include`、`exclude`、`paths`、输出目录和 build info 路径留在消费方，避免共享配置中的相对路径按 toolchain 目录解析
- Vitest 的框架插件、coverage 范围与 setup 文件留在消费方；应用 alias 由 Vite helper 生成
- Biome 的 VCS、仓库路径相关插件及工作区生成目录排除留在根配置或对应工作区
- 配置变更须运行 `pnpm --filter @sjtu-knowledge/toolchain run verify`，并验证所有消费方
