# WeKnora SDK

`@sjtu-knowledge/weknora-sdk` 是面向本项目业务需求的 WeKnora TypeScript SDK，覆盖：

- Organization workspace 管理
- 知识搜索
- 知识库管理
- 文件、标签和 Chunk 管理
- Organization 成员及资源共享

SDK 默认调用 `/api/v1`，支持 `X-API-Key` 和 Bearer Token 认证。

## 目录

- [快速开始](#快速开始)
- [认证与错误处理](#认证与错误处理)
- [Workspace 管理](#workspace-管理)
- [知识搜索](#知识搜索)
- [知识库管理](#知识库管理)
- [知识管理](#知识管理)
- [Organization 管理](#organization-管理)
- [请求取消](#请求取消)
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
| `organizationId` | `string` | 可选，客户端当前选择的 Organization workspace |
| `apiPrefix` | `string` | 可选，默认 `api/v1` |
| `headers` | `HeadersInit` | 可选的公共请求头 |
| `timeout` | `number \| false` | 请求超时，默认 30 秒 |
| `retry` | ky retry options | 重试配置，默认不重试 |
| `fetch` | `typeof fetch` | 自定义 Fetch 实现，主要用于测试或服务端代理 |

## 认证与错误处理

### 更换认证凭证

`withAuth` 返回一个新客户端，不修改原客户端：

```ts
const anotherTenantClient = client.withAuth({ token: anotherToken });
```

认证凭证决定 WeKnora Tenant 认证上下文和底层资源所有权边界。它不代表产品层 workspace。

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

## Workspace 管理

本项目使用 WeKnora `Organization` 作为产品层 workspace。Tenant 只负责认证上下文和底层资源所有权。

| 方法 | 说明 |
| --- | --- |
| `workspaces.create/list/get/update/delete` | Workspace CRUD |
| `workspaces.searchUsers/invite/members` | 搜索、邀请和列出成员 |
| `workspaces.updateMemberRole/removeMember` | 调整角色和移除成员 |
| `workspaces.selected` | 获取客户端当前选择的 workspace |
| `workspaces.knowledgeBases/agents` | 当前 workspace 的资源视图 |
| `workspaces.addKnowledgeBase/updateKnowledgeBasePermission/removeKnowledgeBase` | 当前 workspace 的知识库关联 |
| `workspaces.addAgent/removeAgent` | 当前 workspace 的 Agent 关联 |

### Workspace CRUD

```ts
const workspace = await client.workspaces.create({
  name: "招生知识空间",
  description: "招生政策与常见问题",
});

const workspaces = await client.workspaces.list();
const detail = await client.workspaces.get(workspace.id);
await client.workspaces.update(workspace.id, { name: "本科招生知识空间" });
await client.workspaces.delete(workspace.id);
```

### 选择当前 Workspace

WeKnora 没有修改服务端认证上下文的 workspace 切换接口。SDK 的 `withWorkspace` 仅保存当前
`organizationId`，并让当前空间视图始终调用 Organization 资源接口：

```ts
const workspaceClient = client.withWorkspace("org-id");

const current = await workspaceClient.workspaces.selected();
const knowledgeBases = await workspaceClient.workspaces.knowledgeBases();
const agents = await workspaceClient.workspaces.agents();
```

未选择 workspace 时调用上述当前空间方法会抛出 `WorkspaceNotSelectedError`。

### Workspace 成员

Organization 角色为 `owner/admin/editor/viewer`：

```ts
const users = await client.workspaces.searchUsers("org-id", "zhang", 10);
await client.workspaces.invite("org-id", users[0].id, "editor");

const members = await client.workspaces.members("org-id");
await client.workspaces.updateMemberRole("org-id", members[0].user_id, "viewer");
await client.workspaces.removeMember("org-id", members[0].user_id);
```

### Workspace 资源关联

知识库及 Agent 仍属于创建者的 Tenant，必须通过 share API 加入 Organization：

```ts
const workspaceClient = client.withWorkspace("org-id");

const share = await workspaceClient.workspaces.addKnowledgeBase("kb-id", "editor");
await workspaceClient.workspaces.updateKnowledgeBasePermission("kb-id", share.id, "viewer");
await workspaceClient.workspaces.removeKnowledgeBase("kb-id", share.id);

const agentShare = await workspaceClient.workspaces.addAgent("agent-id", "viewer");
await workspaceClient.workspaces.removeAgent("agent-id", agentShare.id);
```

## 知识搜索

| 方法 | 说明 |
| --- | --- |
| `search.hybrid` | 支持文档、标签、跨库范围和阈值的混合检索 |
| `search.knowledge` | 简化知识检索 |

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

普通混合检索不提供请求级查询扩展或 Rerank 开关。这些能力需要通过 Agent 配置和
`agent-chat` 使用。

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

## Organization 管理

`client.organizations` 与 `client.workspaces` 指向同一个 API 实例。前者适合表达底层
Organization 和共享关系，后者适合表达产品层 workspace。

| 方法 | 说明 |
| --- | --- |
| `organizations.create/list/get/update/delete` | Organization CRUD |
| `organizations.searchUsers/invite/members` | 成员邀请和列表 |
| `organizations.updateMemberRole/removeMember` | 成员角色管理 |
| `organizations.shareKnowledgeBase/knowledgeBaseShares` | 创建和查询知识库共享 |
| `organizations.updateKnowledgeBaseShare/removeKnowledgeBaseShare` | 修改或删除知识库共享 |
| `organizations.organizationKnowledgeBaseShares/sharedKnowledgeBases` | Organization 知识库共享视图 |
| `organizations.shareAgent/agentShares/removeAgentShare` | Agent 共享管理 |
| `organizations.organizationAgentShares/sharedAgents` | Organization Agent 共享视图 |

```ts
const shares = await client.organizations.knowledgeBaseShares("kb-id");
await client.organizations.shareKnowledgeBase("kb-id", "org-id", "viewer");

const agentShares = await client.organizations.agentShares("agent-id");
await client.organizations.shareAgent("agent-id", "org-id", "viewer");

const organizationKnowledgeBases =
  await client.organizations.sharedKnowledgeBases("org-id");
const organizationAgents = await client.organizations.sharedAgents("org-id");
```

有效资源权限由共享权限和当前用户在 Organization 中的角色共同决定。

## 请求取消

所有公开请求方法最后一个参数都支持 `RequestOptions`：

```ts
const controller = new AbortController();

const request = client.knowledgeBases.list({ signal: controller.signal });
controller.abort();
await request;
```

也可以通过 `headers` 添加单次请求头。

## WeKnora API 文档

- [Organization API](https://github.com/Tencent/WeKnora/blob/main/docs/api/organization.md)
- [知识搜索 API](https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-search.md)
- [知识库 API](https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md)
- [知识 API](https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md)
- [标签 API](https://github.com/Tencent/WeKnora/blob/main/docs/api/tag.md)
- [Chunk API](https://github.com/Tencent/WeKnora/blob/main/docs/api/chunk.md)
- [Agent API](https://github.com/Tencent/WeKnora/blob/main/docs/api/agent.md)
- [Chat API](https://github.com/Tencent/WeKnora/blob/main/docs/api/chat.md)
