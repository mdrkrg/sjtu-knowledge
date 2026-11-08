# WeKnora SDK

`@sjtu-knowledge/weknora-sdk` 是面向本项目业务需求的 WeKnora TypeScript SDK，覆盖：

- Workspace（后端 Tenant）认证上下文
- Workspace 生命周期、成员 RBAC 与邀请
- Shared Space（后端 Organization）管理与资源共享
- 知识搜索
- 查询理解与查询扩展增强检索
- 知识库管理
- 文件、标签和 Chunk 管理

SDK 默认调用 `/api/v1`，支持 `X-API-Key` 和 Bearer Token 认证。

## 目录

- [快速开始](#快速开始)
- [认证与错误处理](#认证与错误处理)
- [Workspace 认证上下文](#workspace-认证上下文)
- [Workspace 管理](#workspace-管理)
- [Shared Space 管理](#shared-space-管理)
- [知识搜索](#知识搜索)
- [知识库管理](#知识库管理)
- [知识管理](#知识管理)
- [请求取消](#请求取消)
- [开发与验证](#开发与验证)
- [WeKnora API 文档](#weknora-api-文档)

## 快速开始

```ts
import { WeKnoraClient } from "@sjtu-knowledge/weknora-sdk";

const client = new WeKnoraClient({
  baseUrl: "https://weknora.example.com",
  apiKey: process.env.WEKNORA_API_KEY!,
});
```

也可以使用 Bearer Token：

```ts
const client = new WeKnoraClient({
  baseUrl: "https://weknora.example.com",
  token: accessToken,
});
```

构造参数：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `baseUrl` | `string` | WeKnora 服务地址 |
| `apiKey` | `string` | `X-API-Key`，与 `token` 互斥 |
| `token` | `string` | Bearer Token，与 `apiKey` 互斥 |
| `sharedSpaceId` | `string` | 可选，当前选择的 Organization-backed Shared Space |
| `apiPrefix` | `string` | 可选，默认 `api/v1` |
| `headers` | `HeadersInit` | 可选的公共请求头 |
| `timeout` | `number \| false` | 请求超时，默认 30 秒 |
| `retry` | ky retry options | 重试配置，默认不重试 |
| `fetch` | `typeof fetch` | 自定义 Fetch 实现，主要用于测试或服务端代理 |

资源方法的可选请求参数支持 `signal`、`headers` 和 `timeout`；其中 `timeout` 可为毫秒数或
`false`，用于覆盖当前客户端的默认值。

## 认证与错误处理

### 更换认证凭证

`withAuth` 返回一个新客户端，不修改原客户端：

```ts
const anotherWorkspaceClient = client.withAuth({ token: anotherToken });
```

认证凭证决定后端 Tenant（SDK 的 Workspace）认证上下文和资源所有权边界；它不代表 Shared Space。

### API 错误

HTTP 错误或响应中的 `success: false` 会转换为 `WeKnoraApiError`：

```ts
import { WeKnoraApiError } from "@sjtu-knowledge/weknora-sdk";

try {
  await client.knowledgeBases.get("kb-id");
} catch (error) {
  if (error instanceof WeKnoraApiError) {
    console.error(error.status, error.code, error.message, error.details);
  }
}
```

## Workspace 认证上下文

Workspace 是后端 Tenant 的产品名称。SDK 通过不可变的 `workspaceId` 客户端配置发送后端 wire header `X-Tenant-ID`；`withWorkspace(id)` 返回固定该值的客户端。后端路径、header 与 payload 中的 `tenant` 拼写均为 wire protocol。

```ts
const session = new WeKnoraSession({ baseUrl, tokenStore });
const scoped = session.client.withWorkspace(7); // 每个请求带 X-Tenant-ID: 7
await scoped.knowledgeBases.list();

// 重签 JWT 并校验成员资格，返回 scoped client：
const switched = await session.switchWorkspace(7, refreshToken); // POST /auth/switch-tenant
```

## Workspace 管理

`workspaces` 封装后端 Tenant 生命周期、成员和邀请 API。集合操作从基础客户端调用；
针对单个 Workspace 的操作必须先用 `withWorkspace(id)` 建立不可变作用域，使路径中的
Tenant ID 与 `X-Tenant-ID` 始终一致。

```ts
const created = await session.client.workspaces.create({
  name: "SE2303",
  description: "2026 summer project",
});

const workspace = session.client.withWorkspace(created.id);
await workspace.workspaces.update({ description: "Course material assistant" });
const members = await workspace.workspaces.listMembers({ page: 1, page_size: 20 });
```

产品邀请默认使用待接受流程；`addMemberDirectly` 会跳过确认并立即创建成员，只适合运维、
迁移或外部身份源同步。

```ts
const invitation = await workspace.workspaces.inviteMember({
  email: "student@example.com",
  role: "contributor",
  message: "Welcome",
});

const inbox = await session.client.workspaces.listMyInvitations();
await session.client.workspaces.acceptInvitation(invitation.id);
```

Workspace 角色是 `owner/admin/contributor/viewer`。当前 WeKnora 路由只允许 owner 更新或
删除 Workspace、直接添加/移除成员、调整角色和管理邀请；最后一位 active owner 不能被
降级、移除或主动退出。创建、删除、退出或接受邀请后，SDK 不会隐式切换 Workspace，
调用方应刷新 `auth.me()` 并显式选择后续作用域。

未选择 Workspace 时调用作用域方法会抛出 `WorkspaceNotSelectedError`。Shared Space
仍由 `sharedSpaces` 管理，使用不同的 Organization 角色，不能与 Workspace 成员 API 混用。

## Shared Space 管理

Shared Space 是后端 Organization 的产品名称。`sharedSpaces` 保留 `/organizations` 路由和 `organization_id` 等 wire fields。

| 方法 | 说明 |
| --- | --- |
| `sharedSpaces.create/list/get/update/delete` | Shared Space CRUD |
| `sharedSpaces.searchUsers/invite/members` | 搜索、邀请和列出成员 |
| `sharedSpaces.updateMemberRole/removeMember` | 调整角色和移除成员 |
| `sharedSpaces.selected` | 获取客户端当前选择的 Shared Space |
| `sharedSpaces.knowledgeBases/agents` | 当前 Shared Space 的资源视图 |
| `sharedSpaces.addKnowledgeBase/updateKnowledgeBasePermission/removeKnowledgeBase` | 当前 Shared Space 的知识库关联 |
| `sharedSpaces.addAgent/removeAgent` | 当前 Shared Space 的 Agent 关联 |

```ts
const sharedSpace = await client.sharedSpaces.create({ name: "招生共享空间" });
const sharedSpaceClient = client.withSharedSpace(sharedSpace.id);
const current = await sharedSpaceClient.sharedSpaces.selected();
const knowledgeBases = await sharedSpaceClient.sharedSpaces.knowledgeBases();
const share = await sharedSpaceClient.sharedSpaces.addKnowledgeBase("kb-id", "editor");
await sharedSpaceClient.sharedSpaces.updateKnowledgeBasePermission("kb-id", share.id, "viewer");
```

`withSharedSpace` 返回新客户端且不会改变 Workspace 认证或 `X-Tenant-ID`。未选择 Shared Space 时，selected-context 方法抛出 `SharedSpaceNotSelectedError`。

后端仍使用 `/organizations`、`organization_id`、`organization_name`、`org_name`、`source_tenant_id` 和 `tenant_id` 作为 wire route 或 response keys。

## 知识搜索

| 方法 | 说明 |
| --- | --- |
| `search.hybrid` | 支持文档、标签、跨库范围和阈值的混合检索 |
| `search.knowledge` | 简化知识检索 |
| `search.retrieve` | 带查询理解、查询扩展、Rerank 和 MMR 的增强检索 |

### 混合检索

```ts
const results = await client.search.hybrid("kb-id", {
  query_text: "2026 年报名条件",
  knowledge_ids: ["knowledge-id"],
  tag_ids: ["tag-id"],
  disable_keywords_match: false,
  disable_vector_match: false,
  vector_threshold: 0.5,
  keyword_threshold: 0.3,
  match_count: 10,
  skip_context_enrichment: false,
});
```

每个结果包含 Chunk ID、正文、来源知识、分数、序号和字符偏移等引用信息。

### 简化检索

```ts
const results = await client.search.knowledge({
  query: "奖学金政策",
  knowledge_base_ids: ["kb-1", "kb-2"],
});
```

### 增强检索

`search.retrieve` 执行查询理解与增强检索管线，但不调用 LLM 生成答案。调用方可以使用返回的意图、改写查询和 Chunk 自行组织 prompt 与引用：

```ts
const retrieval = await client.search.retrieve({
  query: "这个登录问题怎么修？",
  knowledge_base_ids: ["kb-1", "kb-2"],
  knowledge_ids: ["knowledge-1"],
  mentioned_items: [
    {
      id: "tag-1",
      type: "tag",
      kb_id: "kb-1",
      name: "故障排查",
    },
  ],
  enable_query_understand: true,
  enable_query_expansion: true,
  chat_model_id: "knowledge-qa-model-id",
  rerank_model_id: "rerank-model-id",
  history: [
    { role: "user", content: "登录功能在哪里？" },
    { role: "assistant", content: "在统一身份认证页面。" },
  ],
}, { timeout: 130_000 });

console.log(retrieval.rewrite_query, retrieval.intent, retrieval.results);
```

必须至少提供一个 `knowledge_base_id`、`knowledge_base_ids`、`knowledge_ids`，或包含有效 `id` 和 `kb_id` 的 Tag mention。裸 `tag_ids` 仅在同时指定恰好一个显式 `knowledge_base_id` 时合法；跨 KB Tag 过滤必须使用 `mentioned_items` 显式绑定 Tag 与 KB。范围组合由服务端校验，非法组合以 400 返回。`history` 最多 100 条且 role 只能是 `user` 或 `assistant`；服务端只注入完整的 query/answer 对，丢弃未配对消息，并按其 `MaxRounds` 配置保留最近轮次。

`enable_query_understand` 和 `enable_query_expansion` 未传时均由服务端按 `true` 处理。查询理解失败或输出不可解析时，`rewrite_query` 回退为原始 `query`；未知意图回退为 `kb_search`。无需检索的已知意图（例如 `greeting`）会正常返回改写信息和空 `results`。全局禁用 rewrite 时，服务端在解析 `chat_model_id` 前跳过整个查询理解阶段。

`chat_model_id` 和 `rerank_model_id` 均为可选。省略 `rerank_model_id` 时，服务端先使用 Tenant RetrievalConfig 中配置的 `rerank_model_id`，再自动探测首个可用的 Rerank 模型。

结果顺序由服务端确定：`score` 降序、`knowledge_id` 升序、`chunk_type` 升序、`chunk_index` 升序、`id` 升序。无可用 rerank 模型或 rerank API 调用失败时，服务端以未 rerank 结果继续并执行 Top K 兜底；指定的 `rerank_model_id` 无法匹配时返回 403，模型加载失败时返回 500。

### 结果中的引用证据与 artifact 坐标

`KnowledgeRetrieveResult.content` 只是面向聊天的投影，不是引用权威；引用证据在
`citations[]` 中：

- `citations[].text` 是 artifact 原始文本；`citations[].start_at`/`end_at` 是该 Markdown 中
  Unicode code-point（Go rune）的左闭右开 `[start, end)` 偏移，可直接用于精确切片。
- `citations[].locatable = false` 表示文本由查询扩展或生成产生，`start_at`/`end_at` 均为 `0`，
  只能作为生成上下文，不得用于定位。
- `citations[].chunk_id`、`knowledge_id`、可选 `knowledge_base_id`、`chunk_type` 标明证据来源。
  后端 parent expansion 会额外返回 `chunk_type = "parent_text"` 的 citation。
- `parse_attempt`、`artifact_sha256`、`artifact_available` 标明 citations 对应的 artifact 版本。
  取 artifact 时传入 `attempt: parse_attempt`，并在 `artifact_sha256` 存在时把它与返回的
  `sha256` 精确比对；`artifact_available = false` 时不要加载 artifact。
- citations 不是 `content` 的分区，也不保证覆盖 `content`；调用方应把 citations 当作引用证据、
  把 `content` 当作生成上下文。

```ts
for (const result of retrieval.results) {
  for (const citation of result.citations) {
    if (!citation.locatable) continue; // 仅可用于生成上下文，不能高亮
    const artifact = await client.knowledge.getArtifact(result.knowledge_id, "markdown", {
      ...(result.parse_attempt ? { attempt: result.parse_attempt } : {}),
    });
    if (result.artifact_sha256 && artifact.sha256 !== result.artifact_sha256) continue;
    // start_at/end_at 是 rune 偏移，先转成 rune 视图再切片，避免非 BMP 字符错位。
    const slice = Array.from(artifact.content)
      .slice(citation.start_at, citation.end_at)
      .join("");
    if (slice !== citation.text) continue; // 版本或文本漂移，降级为不可引用
    console.log(citation.chunk_id, citation.text);
  }
}
```

> **不兼容变更（WeKnora v0.9.0）：** `KnowledgeRetrieveResult` 不再返回 `content_segments`，
> 请改用 `citations`；以 `content` 切分或拼接 segment 文本定位引用的实现需要重写。

服务端完整管线的超时上限为 120 秒，而 SDK 默认请求超时为 30 秒。需要容纳慢模型或
大范围检索时，应像上例一样只为该请求提供超过服务端上限的 `timeout`，无需延长其他
SDK 请求的超时。

## 知识库管理

| 方法 | 说明 |
| --- | --- |
| `knowledgeBases.create/list/get/update/delete` | 知识库 CRUD |
| `knowledgeBases.togglePin` | 切换知识库置顶状态 |
| `knowledgeBases.copy/copyProgress` | 异步复制及进度查询 |
| `knowledgeBases.duplicate` | 仅复制知识库设置 |
| `knowledgeBases.moveTargets` | 查询文档迁移兼容目标 |

```ts
const knowledgeBase = await client.knowledgeBases.create({
  name: "招生政策",
  description: "历年招生政策文件",
  type: "document",
  chunking_config: {
    chunk_size: 1000,
    chunk_overlap: 100,
  },
});

const list = await client.knowledgeBases.list();
const detail = await client.knowledgeBases.get(knowledgeBase.id);
await client.knowledgeBases.update(knowledgeBase.id, { description: "最新招生政策" });
await client.knowledgeBases.togglePin(knowledgeBase.id);
await client.knowledgeBases.delete(knowledgeBase.id);
```

### 复制和迁移目标

```ts
const copyTask = await client.knowledgeBases.copy({
  source_id: "source-kb",
  target_id: "target-kb",
});
const progress = await client.knowledgeBases.copyProgress(copyTask.task_id);

const duplicate = await client.knowledgeBases.duplicate("kb-id");
const targets = await client.knowledgeBases.moveTargets("kb-id");
```

## 知识管理

| 方法 | 说明 |
| --- | --- |
| `knowledge.upload/createFromUrl/createManual` | 创建文件、URL 或 Markdown 知识 |
| `knowledge.list/get/batch/filter` | 列出、读取和筛选知识 |
| `knowledge.update/updateManual/delete/clear` | 更新、删除或清空知识 |
| `knowledge.preview/download` | 预览和下载原始文件 |
| `knowledge.reparse/cancelParse` | 管理解析任务 |
| `knowledge.batchDelete` | 同一知识库内批量删除 |
| `knowledge.move/moveProgress` | 跨知识库迁移及进度查询 |
| `knowledge.listTags/createTag/updateTag/deleteTag/updateTags` | 标签管理 |
| `knowledge.listChunks/getChunk/updateChunk/deleteChunk/deleteAllChunks` | Chunk 管理和引用回溯 |

### 上传文件

SDK 使用 `Blob`，可在浏览器和现代 Node.js 中使用：

```ts
const knowledge = await client.knowledge.upload("kb-id", {
  file,
  fileName: "policies/2026.pdf",
  metadata: { source: "admission-office" },
  tagId: "tag-id",
  channel: "api",
});
```

不要自行设置 multipart `Content-Type`；Fetch 会自动生成 boundary。

### 创建 URL 或 Markdown 知识

```ts
await client.knowledge.createFromUrl("kb-id", {
  url: "https://example.com/policy.pdf",
  title: "招生政策",
});

await client.knowledge.createManual("kb-id", {
  title: "报名说明",
  content: "# 报名说明\n\n...",
  status: "published",
});
```

### 列表、详情和文件内容

```ts
const page = await client.knowledge.list("kb-id", {
  page: 1,
  pageSize: 20,
  parseStatus: "completed",
  fileType: "pdf",
});

const knowledge = await client.knowledge.get("knowledge-id");
const previewResponse = await client.knowledge.preview("knowledge-id");
const downloadResponse = await client.knowledge.download("knowledge-id");
```

`preview` 和 `download` 返回原始 `Response`，调用方可读取 `blob()`、响应类型和文件名。

### 解析和批量操作

```ts
await client.knowledge.reparse("knowledge-id");
await client.knowledge.cancelParse("knowledge-id");

const deletion = await client.knowledge.batchDelete("kb-id", ["knowledge-1", "knowledge-2"]);
const move = await client.knowledge.move({
  knowledge_ids: ["knowledge-1"],
  source_kb_id: "source-kb",
  target_kb_id: "target-kb",
  mode: "reuse_vectors",
});
const moveProgress = await client.knowledge.moveProgress(move.task_id);
```

### 标签

```ts
const tags = await client.knowledge.listTags("kb-id");
const tag = await client.knowledge.createTag("kb-id", {
  name: "招生政策",
  color: "#1677ff",
});
await client.knowledge.updateTag("kb-id", tag.id, { name: "本科招生政策" });
await client.knowledge.updateTags({ "knowledge-id": tag.id }, "kb-id");
await client.knowledge.deleteTag("kb-id", tag.id, true);
```

### Chunk 和引用回溯

```ts
const chunks = await client.knowledge.listChunks("knowledge-id", {
  page: 1,
  pageSize: 20,
});
const chunk = await client.knowledge.getChunk("chunk-id");
await client.knowledge.updateChunk("knowledge-id", chunk.id, {
  content: "修订后的内容",
});
await client.knowledge.deleteChunk("knowledge-id", chunk.id);
```

## Shared Space sharing APIs

`client.sharedSpaces` 是唯一的 Shared Space API。它使用后端 Organization routes 与 wire fields：

| 方法 | 说明 |
| --- | --- |
| `sharedSpaces.shareKnowledgeBase/knowledgeBaseShares` | 创建和查询知识库共享 |
| `sharedSpaces.updateKnowledgeBaseShare/removeKnowledgeBaseShare` | 修改或删除知识库共享 |
| `sharedSpaces.sharedSpaceKnowledgeBaseShares/sharedKnowledgeBases` | Shared Space 知识库共享视图 |
| `sharedSpaces.shareAgent/agentShares/removeAgentShare` | Agent 共享管理 |
| `sharedSpaces.sharedSpaceAgentShares/sharedAgents` | Shared Space Agent 共享视图 |

```ts
const shares = await client.sharedSpaces.knowledgeBaseShares("kb-id");
await client.sharedSpaces.shareKnowledgeBase("kb-id", "org-id", "viewer");

const agentShares = await client.sharedSpaces.agentShares("agent-id");
await client.sharedSpaces.shareAgent("agent-id", "org-id", "viewer");

const sharedKnowledgeBases = await client.sharedSpaces.sharedKnowledgeBases("org-id");
const sharedAgents = await client.sharedSpaces.sharedAgents("org-id");
```

有效资源权限由共享权限和当前用户在后端 Organization 中的角色共同决定。

## 请求取消

所有公开请求方法最后一个参数都支持 `RequestOptions`：

```ts
const controller = new AbortController();

const request = client.knowledgeBases.list({ signal: controller.signal });
controller.abort();
await request;
```

也可以通过 `headers` 添加单次请求头。

## 开发与验证

```sh
pnpm --filter @sjtu-knowledge/weknora-sdk run build        # tsc build to dist/
pnpm --filter @sjtu-knowledge/weknora-sdk run typecheck
pnpm --filter @sjtu-knowledge/weknora-sdk run test         # hermetic vitest
pnpm --filter @sjtu-knowledge/weknora-sdk run test:coverage
pnpm --filter @sjtu-knowledge/weknora-sdk run lint
pnpm --filter @sjtu-knowledge/weknora-sdk run format
```

消费方（`apps/web`、`apps/provisioning-daemon`）通过 workspace 依赖使用构建产物；改动后需重新 `build`。模块与测试约定见 `packages/weknora-sdk/AGENTS.md`。

## WeKnora API 文档

- [Organization API](https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md)
- [知识搜索 API](https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-search.md)
- [知识库 API](https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md)
- [知识 API](https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md)
- [标签 API](https://github.com/Tencent/WeKnora/blob/main/docs/api/tag.md)
- [Chunk API](https://github.com/Tencent/WeKnora/blob/main/docs/api/chunk.md)
- [Agent API](https://github.com/Tencent/WeKnora/blob/main/docs/api/agent.md)
- [Chat API](https://github.com/Tencent/WeKnora/blob/main/docs/api/chat.md)
