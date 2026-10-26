# packages/frontend-utils: 前端应用共享工具

被 `apps/web` 与 `apps/provisioning-web` 共用的无框架纯工具。模块按子路径导出，互不重导出，服务端（middleware、路由重定向、SSR）与浏览器端共用同一实现。

## 模块

- `src/app-path.ts` → `@sjtu-knowledge/frontend-utils/app-path`：base-aware 应用路径、API 路径与公开 URL helper，全部显式接收 base 或环境值。调用方各自传入 `process.env.APP_BASE_PATH` 或 `import.meta.env.BASE_URL`；库内不读取任何构建环境。
- `src/guide.ts` → `@sjtu-knowledge/frontend-utils/guide`：`GuideRect`、`GuideBubbleSize`、`GuideDock`、`guideDock`、`clipRect`、`sceneRect`、`bubblePosition`、`rectStyle`、`rectVariables`。
- `src/response.ts` → `@sjtu-knowledge/frontend-utils/response`：向可变响应就地写 header，并为 header 不可变的响应提供重建回退。

## 约定

- 无框架与领域依赖：处理字符串、数字与标准 Web API，不引用 Solid、DOM 元素或应用领域类型。
- 不提供根入口：新增共享模块时增加一条子路径导出，避免同一函数出现两种导入路径。
- 新工具必须先有两个前端应用的实际调用方，不为单一应用预建抽象。
- app-path：只有 `/` 与 `/<path>/` 两种规范形态；`base` 为空串按 `/` 处理；查询串与哈希原样保留，不得在拼接或剥离时编码/解码。
- guide：`rectStyle` 供内联 `style` 使用，`rectVariables` 供 CSS 变量消费方使用；两者只做序列化。`guideDock` 的阈值（宽 1100 / 高 600，横屏 480）是 Portal 教程的断点；`apps/web` 有自己的断点，直接传 `GuideDock` 而不调用它。
