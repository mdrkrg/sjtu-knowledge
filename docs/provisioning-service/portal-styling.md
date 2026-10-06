# Portal 样式与紧凑布局

Portal 使用 Panda，与 Web 保持同一种样式引擎，但不从 Web 导入组件或复制整套主题。
紧凑布局：平面背景、8px 内容面、4px 控件圆角、44px 按钮目标，五类状态默认可见。
页面布局、状态文案、授权条件、删除二次确认与 API 边界保持独立；样式改动不改变业务行为。

## 样式所有权

- `apps/provisioning-web/panda.config.ts`：颜色、间距、圆角 tokens；900px/580px 最大宽度条件；keyframes。
- `src/styles/recipes.ts`：Button、Badge、Alert 的基础与 tone variants。
- `src/styles/ui.ts`：通过 `css.raw` 定义页面布局与控件扩展，使用处通过 `css` 合并；不能拼接互相覆盖的 utility class。
- `src/styles/global.ts`：document baseline，包括 `[hidden]` 与 Ark 控件的隐藏语义；关闭额外 preflight，避免 reset 重叠。
- `src/styles.css`：仅声明 reset/base/tokens/recipes/utilities layers；PostCSS 提取真正的组件与页面 CSS。
- 独立 LTI 错误 HTML 保持自包含静态 CSS，不依赖应用启动成功。

Button 的 `css` 扩展属性接受 Panda 样式对象。recipe 负责基础与 tone，utilities layer 负责实例覆盖。
扩展多个样式对象时用 `css.raw(a, b)` 合并；同一元素不再同时使用手写 class/style。
Ark 保持弹窗行为与无障碍职责；Lucide 保持图标职责。Portal 保留 Park CLI 与配置骨架。

`components.json` 是 Park CLI 添加组件时的配置，不参与 Panda/Vite 编译或应用运行。
现有控件仍为本地薄封装；保留配置与 CLI 开发依赖，不自动生成组件或引入整套 Park 主题。

## 开发与部署

Vitest 无需样式引擎编译插件；开发时 PostCSS 提取的 CSS 由 Vinxi 内嵌进 SSR style 标签，生产构建输出独立 CSS 资产。

## 样式边界与验收

保留两个角色页面、状态组件与危险操作的既有行为：loading/disabled、alert role、表格局部滚动与长文本断行。
不为测试添加 tone 标记，也不断言生成 class、Grid 实现、固定卡片高度或空态 margin。

持久业务回归入口见 [`../../e2e/CASES.md`](../../e2e/CASES.md) 的 T9；业务规格见
[`unified-course-center-spec.md`](unified-course-center-spec.md)。
