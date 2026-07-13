# SJTU Knowledge Base

## Git 钩子

**对于新 Clone 的项目请执行以下步骤**

这是 pnpm monorepo：共享开发工具、唯一锁文件和 Git 钩子都在根目录。初始化与安装钩子：

```bash
just sync # run `pnpm install` and `uv sync`
pnpm run hooks:install # install hooks
```

根目录 `biome.json` 是所有 JavaScript/TypeScript 工作区的共享基线；子项目仅保留 `root: false` 的覆盖配置。根目录 `prek.toml` 直接调用根依赖的 Biome，并用文件类型过滤该 hook；通用文件完整性与密钥检查覆盖整个仓库。

新增 Python/uv 或 PostgreSQL 项目时，保留各项目的 `pyproject.toml`/`uv.lock` 或数据库工具配置，将相应已锁定工具的 hook 加入根 `prek.toml`，并按文件类型过滤。钩子不负责安装语言环境或运行完整测试套件。

## Quick Start

环境变量：填写 `apps/backend/.env`

```bash
just frontend dev # 启动前端
just backend # 启动后端
```
