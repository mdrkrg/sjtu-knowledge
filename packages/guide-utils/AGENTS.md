# packages/guide-utils: 引导几何共享库

被 `apps/web` 与 `apps/provisioning-web` 的 `features/guide` 共用的纯几何工具：把教程气泡、聚光区与示例场景框约束在可视视口内。

## 模块

- `src/geometry.ts`：`GuideRect`、`GuideBubbleSize`、`GuideDock`、`guideDock`、`clipRect`、`sceneRect`、`bubblePosition`、`rectStyle`、`rectVariables`。
- `src/index.ts`：包入口，当前仅重导出几何模块。

## 约定

- 无框架与领域依赖：只接收数字矩形，返回数字或 CSS 变量值，不引用 Solid、DOM 或 Portal 领域类型。
- `rectStyle` 供内联 `style` 使用，`rectVariables` 供 CSS 变量消费方使用；两者只做序列化。
- `guideDock` 的阈值（宽 1100 / 高 600，横屏 480）是 Portal 教程的断点；`apps/web` 有自己的断点，直接传 `GuideDock` 而不调用它。
