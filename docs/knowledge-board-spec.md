# Workspace 知识卡片 MVP 规格

- 状态：Draft
- 更新日期：2026-07-27
- 适用范围：`apps/web`

## 1. MVP 目标

知识卡片是 Workspace 内共享的对话记录。MVP 只实现以下闭环：

```text
在一条聊天消息中划词
  -> 创建 Workspace 共享卡片
  -> 修改卡片文字
  -> 点击卡片回到来源消息
```

卡片文字和来源锚点相互独立。修改文字不得改变锚点，以便未来增加 AI 改写时继续复用同一来源。

## 2. 范围决策

### 2.1 选区

- 一次选区必须位于同一条 Message 内。
- 跨 Message 和多个不连续选区不属于 MVP。
- 偏移使用 Unicode code point 计数和左闭右开区间。
- 前端选区和服务端校验使用同一份规范化消息文本。

### 2.2 共享与权限

- Card 属于 Workspace，Workspace 成员可以读取。
- 创建、修改和删除 Card 需要 Workspace 写权限。
- 来源 Session 继续使用现有权限；共享 Card 不自动共享原对话。
- 用户无权访问来源、来源被删除或锚点失效时，Card 仍然可见，但显示“来源不可用”。

### 2.3 不可变锚点

Card 创建后，编辑接口不得修改：

- `source_session_id`
- `source_message_id`
- `source_start_offset`
- `source_end_offset`

来源选错时，用户需要删除 Card 后重新创建。

## 3. 功能需求

### FR-1：划词创建 Card

1. 用户在一条 Message 中选择非空文字。
2. 界面在选区附近显示“创建卡片”。
3. 创建表单以所选文字作为初始内容，并允许用户在保存前修改。
4. 保存后，Card 出现在当前 Workspace 的卡片列表。

服务端必须验证：

- Session 属于路径中的 Workspace，且当前用户有权访问。
- Message 属于该 Session。
- 字符偏移有效且选区非空。
- Card 内容非空且不超过 5,000 个 Unicode code point。

创建失败不得影响聊天发送、接收和浏览。

### FR-2：修改 Card

1. 有写权限的用户可以进入编辑状态。
2. 保存只更新 `content` 和 `updated_at`。
3. 保存后立即显示新文字。
4. 所有来源锚点保持不变。

Card 更新接口只接受 `content`，不得接受来源锚点字段。此边界允许未来由 AI 提议新文字，而不
改变 Card 的来源。

### FR-3：点击 Card 回溯

1. 用户点击 Card 主体。
2. 系统打开来源 Session，并确保来源 Message 已加载。
3. 界面滚动到来源 Message。
4. 字符范围仍可映射时高亮原选区；无法高亮时仍定位到 Message。

Card 内的编辑、删除等独立控件不得触发回溯。来源不可用时不得泄漏用户无权访问的 Session
是否存在。

## 4. 最小数据与接口

### 4.1 数据模型

`workspace_cards` 在现有字段基础上增加：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `source_session_id` | text, nullable | 来源 Session |
| `source_message_id` | text, nullable | 来源 Message |
| `source_start_offset` | integer, nullable | 选区起始偏移 |
| `source_end_offset` | integer, nullable | 选区结束偏移 |

`content` 是 Card 唯一的可编辑正文。锚点允许为空仅用于兼容已有 Card；通过划词创建的新 Card
必须具有完整锚点。已有无锚点 Card 继续显示，但来源不可用。

### 4.2 接口

创建：

```http
POST /api/workspaces/:workspaceId/cards
```

```json
{
  "content": "被记录的文字",
  "source_session_id": "session-id",
  "source_message_id": "message-id",
  "source_start_offset": 10,
  "source_end_offset": 18
}
```

修改：

```http
PATCH /api/workspaces/:workspaceId/cards/:cardId
```

```json
{ "content": "修改后的文字" }
```

获取来源：

```http
GET /api/workspaces/:workspaceId/cards/:cardId/source
```

来源不存在或无权访问时统一返回 `CARD_SOURCE_UNAVAILABLE`。

所有接口必须联合校验 Card ID 和 Workspace ID；所有写请求继续使用现有 CSRF 防护。

## 5. 验收标准

### AC-1：创建和共享

- 用户可以从有效消息选区创建 Card。
- 同一 Workspace 的成员能看到 Card，其他 Workspace 的成员不能看到。
- 空选区、越界偏移、跨 Workspace 来源和无写权限请求被拒绝。

### AC-2：修改不改变锚点

- 用户修改 Card 后看到新文字。
- 修改前后的四个来源锚点字段完全一致。
- 空文字和超过长度限制的文字无法保存。

### AC-3：点击回溯

- 点击 Card 主体会打开来源 Session 并滚动到来源 Message。
- 修改 Card 文字后仍定位到同一 Message 和字符范围。
- 来源不可用时 Card 仍可阅读，并显示统一的不可用状态。

## 6. 非目标与后续

MVP 不实现：

- AI 生成、总结或改写 Card。
- 自动分析聊天历史并批量创建 Card。
- 树状目录、主题聚类和自动整理。
- Canvas、关系图、节点、边和图文件。
- 标签、阶段、学习进度、高级搜索和推荐。
- 后台 AI 任务、预览、重试和模型配置。

MVP 验证后，AI 改写、树状聚类和图结构分别进入独立规格与开发分支。后续功能不得改变
`content` 与不可变来源锚点之间的边界。
