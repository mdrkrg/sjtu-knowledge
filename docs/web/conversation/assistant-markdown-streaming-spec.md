# AI 回复 Markdown 渲染与流式加载态规格

- **Status:** Approved
- **Author:** Codex
- **Date:** 2026-07-24
- **Reviewers:** 项目维护者
- **适用范围**：`apps/web`
- **相关规格**：[`reference-highlight-spec.md`](../retrieval/reference-highlight-spec.md)

> 本规格批准前不得开始实现。

## Context（背景与目标）

当前会话面板把用户消息和 AI 回复的每个 `MessagePart.text` 都直接渲染为 Solid 文本节点。AI 输出中的标题、列表、强调、代码块、表格和链接因此显示为原始 Markdown；同一回复被拆成多个 `text` / `claim` part 时，跨 part 的 Markdown 结构也没有统一渲染边界。项目已经依赖 `marked` 与 `DOMPurify`，并有用于文档原文的 `MarkdownView`，但该组件同时承担证据范围定位，不能直接等同于聊天消息渲染协议。

聊天请求已经通过 SSE `delta` 增量输出，并用 Session 的 `responseStatus = "responding"` 表示请求未终止。当前界面只把发送按钮文字改为“回复中”；首个 `delta` 到达前对话区没有 AI 占位，首个 `delta` 到达后也没有紧邻回复内容的未完成标识。用户无法只看消息列表判断当前回答是否仍在生成。

本功能只改变 AI 回复的展示和客户端临时状态：完整及流式 AI 文本按 Markdown 渲染；从发送被接受到 `complete` 或失败终态期间，同一条临时 AI 回复内显示加载图标。成功标准是：Markdown 结构正确、安全，结构化引用仍在原 Claim 后可交互，加载图标准确表示“该回复尚未完成”，且不改变现有 REST/SSE、持久化或引用数据契约。

## 2. 术语与设计边界

- **AI 回复**：`ChatMessage.role === "assistant"` 的消息；包括持久化终态消息和当前请求的客户端临时消息。
- **消息 Markdown 源文**：按 `message.content` 顺序拼接所有 `part.text` 得到的完整字符串。Markdown 解析边界是一整条消息，不是单个 part。
- **引用锚点**：由 `claim.citations` 派生、插入在对应 Claim 文本末尾的可信 UI 元素；不属于模型 Markdown 源文。
- **临时 AI 回复**：发送请求被客户端接受后立即创建、仅存在于客户端状态的消息。它在首个 `delta` 前允许内容为空，随后累计增量文本。
- **流式阶段**：临时 AI 回复从创建到收到 `complete`、SSE `error`、非正常断流或请求取消之间的阶段。
- **加载图标**：位于临时 AI 回复气泡内、表示该回复尚未完成的视觉 Spinner；其语义由独立可访问状态文本提供。
- **终态 AI 回复**：`complete` 事件携带、已净化引用标签并持久化的 `ChatResponse`。

设计决策：

1. 仅 AI 回复解释 Markdown；用户消息继续按纯文本展示，避免把用户输入意外变成富文本。
2. 一整条 AI 消息只建立一个 Markdown 解析上下文，禁止逐 part 解析后拼 DOM。
3. 引用按钮来自结构化 `CitationPoint`，在 Markdown 净化后挂接；模型文本不能创建引用按钮或可交互 HTML。
4. 临时 AI 回复显式携带客户端流式状态；不得依赖消息 ID 前缀或“最后一条 assistant 消息”等启发式规则判断加载态。
5. 本规格修订 `reference-highlight-spec.md` 的 **NFR-SEC-3** 展示约束：终态文本不再限定为 Solid 纯文本节点，而是先解析 Markdown、再净化并渲染受限 HTML；“不得使用模型原始 HTML”和“引用标签只由服务端解析”仍然有效。

## Functional Requirements（功能需求）

### 3.1 AI Markdown 渲染

- FR-1: 界面 **MUST** 只对 `role = "assistant"` 的消息启用 Markdown 渲染；用户消息中的 Markdown 标记 **MUST** 原样作为文本显示。
- FR-2: 渲染器 **MUST** 按消息内 `MessagePart[]` 的既有顺序构造单一 Markdown 源文，并在一次解析中渲染整条消息；不得分别解析每个 part。
- FR-3: AI 回复与文档 Markdown 预览 **MUST** 支持项目现有 `marked` 默认 GFM 能力，并统一支持同一行的非空 `$…$`、单行或独占分隔行的 `$$…$$`，以及 info string 精确为 `mermaid` 的完整 fenced code block。代码 span、其他 fence、转义美元和货币文本不得误解析。
- FR-4: 空字符串或仅含空白的终态 AI 回复 **MUST NOT** 产生空 Markdown 内容节点；现有服务端 `empty_answer` 错误语义保持不变。
- FR-5: 流式文本 **MUST** 按当前已收到的完整前缀进行 Markdown 渲染。未闭合的强调、链接、代码围栏、表格、TeX 或 Mermaid fence 必须安全显示为普通 Markdown/源码；后续 `delta` 或终态响应闭合后允许重新排版，但不得显示解析异常、原始 HTML 节点或损坏消息列表。
- FR-6: 收到 `complete` 时，界面 **MUST** 使用事件中的终态 `ChatResponse.parts` 替换临时累计文本并重新渲染；不得把临时 `delta` 文本与终态文本二次拼接。
- FR-7: 渲染后的 Markdown **MUST** 具有聊天气泡内的可读样式：相邻顶层块的垂直间距必须为 8–16 CSS px，首个和末个块的外侧 margin 必须为 0；列表保留标记且左缩进至少 20 CSS px；行内代码与代码块可区分；代码块可横向滚动；表格在窄气泡中不得撑破气泡；长普通文本和链接可换行。

### 3.2 安全与链接策略

- FR-8: 不可信 Markdown 产生的 HTML **MUST** 在写入 DOM 前经过现有 `DOMPurify` 配置净化，且原始 HTML、SVG 与 `style` 禁令不得放宽。TeX 与 Mermaid 只能先产生含完整源码的固定安全占位，再异步增强。KaTeX 必须使用 `trust: false`、`strict: "error"`、有限展开和尺寸；Mermaid 必须使用 strict security、禁用 HTML label、文本和边上限，返回 SVG 还必须独立净化并仅接受同 SVG `#fragment` 引用。模型输出中的 `script`、事件处理属性、`style`、`foreignObject`、`iframe`、`object`、`embed`、表单控件和可执行 SVG **MUST** 被移除或显示为无害文本。
- FR-9: 链接 **MUST** 只允许 `http:`、`https:`、`mailto:` 和以单个 `/` 开头的同源绝对路径；`javascript:`、`data:`、`file:`、协议相对 URL（`//host`）及无法解析的 URL **MUST NOT** 成为可点击链接。新窗口打开的链接必须带 `rel="noopener noreferrer"`。
- FR-10: AI Markdown 图片 **MUST** 复用现有文档图片限制：只有当前同源 `/api/documents/` 图片代理 URL 可以加载；外部、数据 URI、blob、本地文件和加载失败的图片必须从回复 DOM 移除，且不得发起对应资源请求。

### 3.3 结构化引用兼容

- FR-11: 引用按钮 **MUST** 仅由终态消息的 `claim.citations` 创建。Markdown 源文中的 `[1]`、脚注、`<cite>`、`<button>` 或伪造占位符不得创建 `.workspace-citation` 元素。
- FR-12: 渲染器 **MUST** 在完整消息级 Markdown 解析中保留每个 Claim 的引用锚点，并在净化后的 DOM 中将其替换为现有可聚焦引用按钮；按钮顺序、可访问名称、`aria-pressed`、点击激活和 Citation Point 合并语义必须保持不变。
- FR-13: 引用锚点 **MUST** 位于对应 Claim 可见内容之后、下一 `MessagePart` 可见内容之前。Markdown 语法跨 `text` / `claim` part 边界时，解析器不得把引用移动到消息末尾，也不得为保持 Markdown 而丢弃引用。
- FR-14: 用户选择 AI 回复文本并生成卡片时，引用按钮及加载状态文本 **MUST NOT** 进入选中文本；Markdown 的可见正文和代码文本继续按 DOM 文本选择结果生成卡片。

### 3.4 流式加载图标与状态转换

- FR-15: 一次合法发送在客户端进入 `responding` 后，界面 **MUST** 立即在该用户消息之后创建一条空的临时 AI 回复；无需等待 SSE `start` 或首个 `delta`。
- FR-16: 临时 AI 回复 **MUST** 在气泡内显示且只显示一个加载图标。首个 `delta` 前显示空内容加图标；收到一个或多个 `delta` 后，图标必须位于当前 Markdown 内容的视觉末尾，并与同一条回复共用 AI 头像和气泡。
- FR-17: 每个 `delta.text` **MUST** 按到达顺序且恰好一次追加到临时 AI 回复源文；加载图标在整个流式阶段持续可见，不得因 Markdown 重新渲染闪现多个实例或移到独立的第二条 AI 消息。
- FR-18: 临时 AI 回复容器 **MUST** 在流式阶段设置 `aria-busy="true"`。加载图标本身必须 `aria-hidden="true"`，同一容器内必须有稳定的 `role="status"`、`aria-live="polite"` 文本“AI 正在回复，内容尚未完成”；逐个 `delta` 不得重复创建 live region。
- FR-19: 收到 `complete` 后，界面 **MUST** 在同一次客户端状态提交中用终态消息替换临时回复、移除加载图标和状态文本，并令终态容器不再处于 `aria-busy="true"`。完成后不得遗留空临时气泡。
- FR-20: 收到 SSE `error`、流在终态事件前结束、请求被取消或 `streamChat` 抛错时，界面 **MUST** 移除临时 AI 回复及加载图标，并继续使用现有 `responseError` 展示错误。已经持久化或已经完成的历史 AI 回复不得受影响。
- FR-21: 加载态 **MUST** 与创建它的 Workspace、Session 和请求关联。切换 Session 或 Workspace 时不得把加载图标显示到其他会话；返回仍在响应的 Session 时应显示其原临时回复，取消或终止后不得恢复旧加载态。
- FR-22: 现有“用户停留在消息列表底部附近才自动跟随最新输出”的规则 **MUST** 同时覆盖临时气泡创建、Markdown 高度变化和加载图标移除；用户主动上滚后不得被强制拉回底部。

## Non-Functional Requirements（非功能需求）

- NFR-SEC-1: 任何模型文本均 **MUST NOT** 创建脚本执行、内联事件、自动提交表单、顶层导航、非允许协议请求或任意 Solid 事件处理器。
- NFR-SEC-2: 引用锚点标识 **MUST** 由客户端为当前消息生成或从结构化 Citation Point 派生，不得接受模型提供的 DOM ID、CSS class、事件属性或引用序号作为可信挂接信息。
- NFR-SEC-3: TeX/Mermaid 增强前 **MUST** 验证安全源码节点仍是稳定占位的唯一直接 Text 子节点且内容未改变；引用按钮或证据标记进入源码后必须拒绝第三方渲染，以结构化可信 UI 优先。
- NFR-PERF-1: 同一 AI 消息的一次可见内容修订 **MUST** 最多调用一次 Markdown 解析和一次净化；不得按 `MessagePart`、Citation Point 或 Markdown token 重复解析完整消息。
- NFR-PERF-2: 同一浏览器动画帧内到达的多个 `delta` **SHOULD** 合并为最多一次 Markdown DOM 提交；`complete` 终态不得因该合并延迟到下一次网络事件。
- NFR-A11Y-1: 加载状态不得只靠动画或颜色表达；在关闭 CSS 动画时，`role="status"` 文本和 `aria-busy` 仍必须准确表示未完成状态。
- NFR-A11Y-2: 当 `prefers-reduced-motion: reduce` 时，Spinner **MUST NOT** 旋转，必须显示静态未完成图标；正常动效下 Spinner 的单次旋转时长不得短于 600ms。
- NFR-A11Y-3: Markdown 正文与背景、链接与背景、行内代码与背景的文字对比度 **MUST** 至少为 4.5:1；引用按钮必须保留现有键盘焦点和可访问名称。
- NFR-COMP-1: 本功能 **MUST NOT** 修改 `ChatRequest`、SSE 事件名及数据、`AnswerPart`、`SourceReference`、数据库表或持久化 JSON。客户端新增的流式字段不得序列化到 API 或数据库。
- NFR-REL-1: 单条消息 Markdown 渲染失败 **MUST NOT** 阻止会话其余消息显示；失败消息必须降级为安全纯文本，并继续正确清除加载态。
- NFR-REL-2: 每次渲染必须返回可幂等取消的 session。异步增强写入前必须验证 session 未取消、root generation 仍最新且占位仍连接；单个公式或图表失败只保留可复制源码并追加固定“公式渲染失败”或“图表渲染失败”状态，不得阻断同消息其他占位。
- NFR-TEST-1: 测试不得断言 `innerHTML` 全量快照；必须断言可见语义、元素角色、安全属性、引用交互和状态转换。

## API Contracts（API 与内部契约）

### 5.1 网络契约

不新增或修改 endpoint。以下现有 SSE 契约保持不变：

现有流式入口保持 `POST /api/sessions/:sessionId/messages`，请求体与事件数据不变。

```ts
interface StreamHandlers {
  start(data: { message_id: string }): void;
  title(data: { title: string }): void;
  delta(data: { text: string }): void;
  complete(data: ChatResponse): void;
  error(data: {
    code: "configuration_error" | "provider_error" | "empty_answer";
    detail: string;
  }): void;
}
```

`start.message_id` 仍是已持久化用户消息 ID，不承担临时 AI 回复 ID 的职责。

### 5.2 客户端消息状态

实现必须以等价的显式状态表达下列语义；具体字段名可遵守现有 controller 模型约定：

```ts
type MessageDeliveryState = "streaming" | "complete";

interface UiChatMessage {
  id: MessageId;
  role: "user" | "assistant";
  content: MessagePart[];
  references?: ChatReference[];
  deliveryState: MessageDeliveryState; // 仅客户端；历史/API 消息映射为 complete
}

interface AssistantMarkdownRenderInput {
  message: UiChatMessage;
  isStreaming: boolean; // 必须与 message.deliveryState 一致
}
```

不允许用 `id.startsWith("streaming-")`、消息数组位置或 Session 全局 `responseStatus` 单独推断某条消息是否显示加载图标。`responseStatus` 继续控制发送按钮和单 Session 并发发送；`deliveryState` 决定消息级展示。

### 5.3 Markdown 与引用渲染契约

```ts
interface CitationAnchor {
  key: string;
  partIndex: number;
  citationIndex: number;
  citation: CitationPoint;
}

interface AssistantMarkdownDocument {
  markdown: string; // 按 part 顺序拼接的完整可见源文
  anchors: CitationAnchor[]; // 仅来自 claim.citations
}
```

必须满足：

```ts
document.markdown === message.content.map((part) => part.text).join("");
document.anchors.length === message.content
  .filter((part) => part.type === "claim")
  .reduce((count, part) => count + part.citations.length, 0);
```

锚点使用的内部占位符不得来自或泄漏到模型可见文本、复制文本、卡片内容或最终 DOM 文本。

## Data Models（数据模型）

### 6.1 `UiChatMessage`

| 字段 | 类型 | 约束/来源 |
| --- | --- | --- |
| `id` | `string` | 终态取服务端 ID；临时回复取客户端请求内唯一 ID |
| `role` | `"user" \| "assistant"` | 仅 assistant 使用 Markdown 与加载态 |
| `content` | `MessagePart[]` | 顺序为 Markdown 与引用落点的权威顺序 |
| `references` | `ChatReference[]?` | 终态引用数据；流式临时回复为空 |
| `deliveryState` | `"streaming" \| "complete"` | 客户端字段；不得持久化 |

### 6.2 `AssistantMarkdownDocument`

| 字段 | 类型 | 约束/来源 |
| --- | --- | --- |
| `markdown` | `string` | 所有 part 文本按原顺序无分隔符拼接 |
| `anchors` | `CitationAnchor[]` | 只从结构化 Claim citations 派生，保持 part 与 citation 顺序 |

本功能不新增数据库实体或列。

## Edge Cases（边界与错误场景）

- EC-1: AI 回复为空且仍在等待首个 `delta` 时，必须显示 AI 气泡和一个加载图标，但不得创建空段落。
- EC-2: 单个 Markdown 构造被任意 SSE chunk 边界拆开时，已收前缀可暂时以普通文本或未闭合块展示；后续 chunk 到达后必须从累计源文得到正确结构，不得重复字符。
- EC-3: `complete` 在临时气泡首次绘制前到达时，最终只能显示一条终态 AI 回复，不得闪留或遗留加载图标。
- EC-4: `delta` 累计文本与 `complete.parts` 不一致时，终态必须以 `complete.parts` 为准。
- EC-5: 终态消息的 Markdown 语法跨越 `text` 和 `claim` part，或 Claim 位于列表项、强调、链接文本、表格单元格、引用块、行内代码及代码块中时，整条消息结构必须保持可解析，引用按钮不得丢失。
- EC-6: 模型输出原始 `<script>`、`<img onerror>`、`<button>`、`<cite>`、伪造锚点字符串、危险 URL 或闭合标签时，不得产生脚本、事件、伪引用按钮或危险导航。
- EC-7: 外部图片与失效同源图片必须移除；图片失败不得令整条回复降级或留下破图图标。
- EC-8: 表格、长 URL、超长单词和代码块超过气泡宽度时，不得扩大消息列或页面水平滚动范围；代码块和表格可在自身容器内横向滚动。
- EC-9: 流式阶段发生 `error`、取消或非正常 EOF 时，临时文本即使已经显示也必须随临时气泡移除，错误提示保留；历史终态消息不变。
- EC-10: 用户在流式输出期间切换 Session/Workspace 后，其他会话不得显示该请求的临时回复或 Spinner；迟到事件也不得写入错误会话。
- EC-11: `prefers-reduced-motion` 在流式阶段变化时，加载图标必须响应媒体查询切换旋转/静态状态，不影响其可访问状态。
- EC-12: Markdown 解析器或净化器对单条消息抛错时，该消息显示安全纯文本；若它是临时回复，加载图标继续由 delivery state 控制，终态到达或失败后正常清除。
- EC-13: 历史消息没有客户端 `deliveryState` 字段时必须映射为 `complete`，不得显示加载图标。
- EC-14: 公式或图表源码包含结构化 citation/evidence sentinel 时，占位可见源码必须保留完整 sentinel 以供 DOM 定位；传给第三方解析器的表达式删除完整受信 sentinel。引用按钮或 evidence mark 随后改变源码子树时，该占位安全降级且可信 UI 保持可用。
- EC-15: 异步 KaTeX/Mermaid 尚未完成时，同一 root 收到新 source 或组件销毁，旧结果必须丢弃；增强改变消息高度时，仅仍跟随当前 Session 底部的消息列表补滚动。

## Acceptance Criteria（验收标准）

### AC-1: 仅 AI 回复启用 Markdown (FR-1, NFR-TEST-1)

Given 会话中各有一条内容为 `**bold**` 的用户消息和 AI 消息，When 渲染会话，Then 用户气泡可见文本仍含两个星号且没有 `strong` 元素，And AI 气泡显示 `strong` 元素且可见文本为 `bold`。

### AC-2: 支持约定的 GFM 结构与气泡布局 (FR-2, FR-3, FR-7, NFR-A11Y-3, EC-8)

Given 一条 AI 消息同时包含标题、段落、强调、删除线、两类列表、任务项、引用块、行内代码、围栏代码、水平线、HTTP 链接和表格，When 渲染该消息，Then 每种结构都产生对应语义元素，And 列表标记可见，And 代码块与表格在固定宽度气泡中不扩大页面水平滚动宽度。

### AC-3: 跨 part Markdown 与引用锚点保持完整 (FR-2, FR-11, FR-12, FR-13, NFR-SEC-2, EC-5)

Given 一条 AI 消息的 Markdown 强调和列表分别跨越 `text` / `claim` part 边界且 Claim 含一个 Citation Point，When 渲染终态消息，Then 整条消息只形成一个连续的正确 Markdown 结构，And 只有一个 `.workspace-citation` 按钮，And 按钮位于 Claim 可见文本之后和下一 part 文本之前，And 点击仍激活对应引用。

### AC-4: 流式 Markdown 从累计源文重排且终态权威 (FR-5, FR-6, FR-17, NFR-PERF-1, EC-2, EC-4)

Given SSE 依次发送 `"**bo"`、`"ld**"` 两个 delta，随后 `complete.parts` 为标题 Markdown，When 各事件被处理，Then 首个 delta 不导致渲染异常，And 第二个 delta 只显示一次加粗 `bold`，And 每次可见修订最多调用一次 Markdown 解析和一次净化，And complete 后临时加粗内容被标题终态完全替换而非拼接。

### AC-5: 恶意 Markdown 被净化 (FR-8, FR-9, FR-10, NFR-SEC-1, NFR-SEC-2, EC-6, EC-7)

Given AI 文本含脚本、事件属性、表单控件、伪造 button/cite、`javascript:` 链接、协议相对链接、外部图片及允许的 HTTPS 链接，When 渲染完成，Then 没有脚本执行、事件属性、表单控件、伪引用按钮或外部图片，And 危险链接不可点击，And HTTPS 链接仍可访问且新窗口行为满足 `noopener noreferrer`。

### AC-5a: TeX 与 Mermaid 安全增强

Given 助手消息或文档预览含有效行内/块级 TeX 和 Mermaid flowchart，When 安全基础 DOM 完成引用与证据装饰后增强，Then 公式产生 KaTeX HTML/MathML，图表产生二次净化后的单一 SVG，And 窄屏不产生页面横向溢出；Given 无效语法、超限图表或被引用/证据改变的源码节点，Then 对应完整源码仍可复制且只出现一个固定失败状态，And 同条消息其他内容继续增强。

### AC-6: 选择正文不包含 UI 元数据 (FR-14)

Given 已渲染的 AI Markdown 含正文、引用按钮和流式状态，When 用户选择整个气泡并触发生成卡片，Then提交的卡片内容包含 Markdown 的可见正文，And 不包含引用序号、“AI 正在回复，内容尚未完成”或加载图标替代文本。

### AC-7: 首 token 前立即显示加载态 (FR-15, FR-16, FR-18, EC-1)

Given 一个可发送的 Session，When 用户提交消息且 SSE 尚未发送 `start` 或 `delta`，Then 用户消息之后存在一条空内容 AI 气泡，And 气泡内恰有一个视觉加载图标和一个 `role="status"` 文本，And 容器 `aria-busy` 为 `true`。

### AC-8: 输出期间加载图标属于同一回复 (FR-16, FR-17, FR-18)

Given 临时 AI 回复已创建，When 多个 delta 到达并形成段落和列表，Then 消息列表中只有一条对应 AI 临时消息，And 只有一个 AI 头像、一个气泡、一个 live region 和一个加载图标，And 图标位于当前 Markdown 内容的视觉末尾，And 所有 delta 文本按顺序恰好出现一次。

### AC-9: 成功完成原子清除加载态 (FR-6, FR-19, EC-3)

Given 一条正在加载且已有部分 Markdown 的临时 AI 回复，When 收到 `complete`，Then 相同列表位置只显示服务端终态内容，And 加载图标和状态文本不存在，And 终态消息不再 `aria-busy="true"`，And 没有空临时气泡。

### AC-10: 失败清除临时输出并保留错误 (FR-4, FR-20, EC-9)

Given 临时 AI 回复已经显示部分 Markdown，When 分别触发 SSE error、`empty_answer`、终态前 EOF、请求取消和客户端异常，Then 每种情况都移除临时 AI 气泡及加载图标且不产生空终态 Markdown 节点，And 显示现有 `responseError`，And 先前终态消息保持不变。

### AC-11: 加载态严格隔离到请求所属会话 (FR-21, EC-10, EC-13)

Given Session A 正在输出且 Session B 只有历史消息，When 用户从 A 切换到 B、再返回 A并最终终止 A 的请求，Then B 从未显示 A 的临时回复或图标，And 返回 A 时终止前仍显示原加载态，And 终止后再次切换不恢复图标，And 无 delivery state 的历史消息始终视为完成。

### AC-12: 降低动态效果时语义不丢失 (FR-18, NFR-A11Y-1, NFR-A11Y-2, EC-11)

Given 系统偏好 `prefers-reduced-motion: reduce`，When AI 正在回复，Then Spinner 不旋转但静态图标仍可见，And `aria-busy="true"` 与唯一的 polite status 文本仍存在，And 切换回正常动效后同一图标恢复不快于 600ms 每圈的旋转。

### AC-13: 位于底部时自动跟随 (FR-22)

Given 消息列表位于底部或距底部不超过现有 48px 阈值，When 临时气泡创建、Markdown 因 delta 增高并最终清除图标，Then 列表在每次修订后跟随到底部。

### AC-14: 用户上滚后不强制跟随 (FR-22)

Given 用户已向上滚动且距底部超过现有 48px 阈值，When 后续 delta 与 complete 到达，Then 滚动位置不被强制改回底部。

### AC-15: 渲染失败安全降级且生命周期正常 (NFR-REL-1, EC-12)

Given 一条 streaming AI 消息在 Markdown 解析或净化时抛错，When 该消息先渲染再收到 complete 或 error，Then 失败期间该消息以不执行 HTML 的纯文本显示且同一会话其他消息正常，And 收到终态后加载态按 complete 或 error 语义正常清除。

### AC-16: 同帧 delta 合并渲染 (NFR-PERF-2)

Given 同一动画帧内连续到达三个 delta，When 浏览器提交这一帧，Then 累计文本按原顺序包含三个 delta，And Markdown DOM 最多提交一次；When 随后在帧提交前收到 complete，Then complete 终态立即替换临时回复而不等待下一网络事件。

### AC-17: 网络与持久化契约保持兼容 (NFR-COMP-1)

Given 功能实现后的聊天请求、SSE 流和终态消息，When 对照现有契约测试与数据库 schema，Then `ChatRequest`、五种 SSE 事件、`AnswerPart`、`SourceReference` 和持久化列形状均未变化，And `deliveryState` 未出现在请求、SSE、响应或持久化 JSON 中。

## Out of Scope（不在范围）

- OS-1: 不为用户消息启用 Markdown；用户富文本编辑需要独立规格。
- OS-2: 不增加 Markdown 编辑器、预览切换、语法工具栏或原始源码视图。
- OS-3: 不支持模型原始 HTML、语法高亮插件、复制代码按钮、`\\(…\\)`/`\\[…\\]` TeX 方言或除指定 TeX/Mermaid 外的自定义 Markdown 扩展。
- OS-4: 不新增“停止生成”、重试、重新生成、消息编辑或 token 级打字光标。
- OS-5: 不修改模型 prompt 来强制 Markdown，也不改变服务端引用解析、SSE 事件或数据库结构。
- OS-6: 不允许任意外部图片；如需远程图片代理与内容安全策略，另行设计。
- OS-7: 不保留失败请求的未持久化部分 AI 输出；失败时按 FR-20 清除。

## 10. 实现与验证约束

规格批准后按现有 SolidStart、Vitest、`marked`、`DOMPurify` 和 Workspace CSS 约定实现，并精确锁定 `katex@0.18.1` 与 `mermaid@11.16.0`；不得引入直接输出 KaTeX HTML 的 marked 扩展。聊天与文档预览必须复用单一“安全基础 DOM + 可取消可信增强” seam，EvidenceSpan 定位与引用按钮在基础 DOM 上完成后才能增强，避免复制第二套安全策略或在 SolidStart SSR 模块求值时初始化 Mermaid。

实现测试至少覆盖：

1. `MarkdownView` 或拆分出的安全 Markdown 内核：GFM 结构、危险 HTML/URL/图片、解析失败降级；
2. 会话消息组件：整消息解析、跨 part 引用锚点、选择文本过滤；
3. controller：临时消息创建、delta 累积、complete 原子替换、四类失败清理、Session 隔离；
4. `WorkspacePage`：首 token 前、输出中、完成后、降低动态效果和自动滚动的端到端组件行为；
5. TypeScript 变更后运行 `pnpm typecheck`，功能完成后运行项目要求的 `just fix` 与 `just verify`。
