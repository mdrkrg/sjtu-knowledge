# 规格：WeKnora SDK DataSource 查找与同步

**规格编号：** SPEC-DS-SDK-001
**作者：** 项目工程团队
**日期：** 2026-07-28
**状态：** Implemented（已实现；保留为行为契约）
**评审人：** 用户与项目工程团队
**上游基线：** Tencent/WeKnora `main`，commit `ffff3fe1815aeba0fe622dbc3affd053732d6008`

## 1. 背景与目标

`@sjtu-knowledge/weknora-sdk` 按产品能力暴露 `knowledgeBases`、`knowledge`、
`search` 等模块；`dataSources` 模块封装 WeKnora DataSource 的查询、手动同步与供给所需的生命周期操作。

本规格定义 `dataSources` 模块的查找与手动同步契约，支持：

1. 按 Knowledge Base ID 列出 DataSource；
2. 按 DataSource ID 获取详情；
3. 触发一次异步手动同步；
4. 列出同步日志和按 Sync Log ID 获取单条日志，以观察进度及终态。

同一 `DataSourcesApi` 还提供供给管线使用的生命周期方法 `create` / `putCredentials` /
`clearCredentials` / `pause` / `resume`（见 §6.1），它们不属于本规格查找/同步契约的核心。
本规格不改变 WeKnora 服务端行为，不实现定时调度，也不在 SDK 内隐藏轮询。

## 2. 已确认决策

| 决策 | 结论 |
| --- | --- |
| “查找”范围 | 列表 + 详情 |
| “同步”范围 | 触发 + 状态查询 |
| SDK 是否等待同步完成 | 否；调用方显式查询日志 |
| 本规格范围 | 只读查找与手动同步；生命周期方法由同一模块另提供（§6.1） |
| 上游依据 | 以固定 commit 的路由、handler、DTO 和 service 源码为准 |

## 3. 术语与状态

| 术语 | 含义 |
| --- | --- |
| DataSource | 外部平台连接与目标 Knowledge Base 的同步绑定 |
| Sync Log | 一次同步任务的状态、计数和错误摘要 |
| 触发同步 | 创建 Sync Log 并将异步任务入队；不表示内容已同步完成 |
| 运行态 | `running` |
| 终态 | `success`、`partial`、`failed`、`canceled` |
| Workspace | WeKnora wire protocol 中的 Tenant；请求由客户端的 `workspaceId` 固定 |

DataSource 的 `paused` 表示停止定时调度。当前上游仍允许手动触发 paused DataSource；SDK
MUST 透传该行为，不得自行拒绝。

## 4. 功能需求

### 4.1 模块与导出

- **FR-1：** SDK MUST 新增 `DataSourcesApi` 模块，并由 `WeKnoraClient.dataSources` 暴露。
- **FR-2：** SDK MUST 从包入口导出 `DataSourcesApi` 及本规格定义的公开类型（含 §6.1 生命周期方法的输入类型）。
- **FR-3：** 模块 MUST 复用现有 `HttpClient`、`RequestOptions`、`encodePath` 和
  `searchParams`，不得建立第二套 transport、认证或错误模型。
- **FR-4：** 所有方法 MUST 接受可选 `RequestOptions`，以支持 `AbortSignal` 和请求级
  headers；不得在模块内吞掉取消错误。

### 4.2 DataSource 查找

- **FR-5：** `dataSources.list(knowledgeBaseId, options?)` MUST 调用
  `GET /api/v1/datasource?kb_id={knowledgeBaseId}` 并返回 `Promise<DataSource[]>`。
- **FR-6：** `list` MUST 将 Knowledge Base ID 作为 `kb_id` query 参数编码；不得拼接未编码
  的动态值。
- **FR-7：** 上游返回空集合时，`list` MUST 返回 `[]`。
- **FR-8：** `dataSources.get(id, options?)` MUST 调用
  `GET /api/v1/datasource/{encodedId}` 并返回 `Promise<DataSource>`。
- **FR-9：** `list` 和 `get` MUST 保留上游 snake_case wire fields，不做运行时重命名或
  Date 转换。
- **FR-10：** DataSource 响应类型 MUST 明确建模脱敏后的 `config` 和凭据配置状态；MUST
  NOT 声明或暗示响应中存在 credential secret。

### 4.3 手动同步

- **FR-11：** `dataSources.triggerSync(id, options?)` MUST 调用
  `POST /api/v1/datasource/{encodedId}/sync`，请求体为 `{}`，并返回
  `Promise<SyncLog>`。
- **FR-12：** `triggerSync` 返回的 `SyncLog.status` 通常为 `running`；SDK MUST NOT 将
  HTTP 200 解释为同步成功，也不得等待任务终态后才 resolve。
- **FR-13：** SDK MUST NOT 自动重试 `triggerSync`。全局 transport 仍可遵循调用方显式
  配置的 retry 策略，但 DataSource 模块不得增加操作级重试。
- **FR-14：** SDK MUST NOT 因 DataSource 状态为 `paused` 或 `error` 在客户端拒绝手动同步；
  上游是状态合法性的权威来源。

### 4.4 同步状态查询

- **FR-15：** `dataSources.listSyncLogs(id, params?, options?)` MUST 调用
  `GET /api/v1/datasource/{encodedId}/logs` 并返回 `Promise<SyncLog[]>`。
- **FR-16：** `params.limit` 省略时 MUST 由上游使用默认值 10；`params.offset` 省略时 MUST
  由上游使用默认值 0。SDK 不得为了默认值主动发送 query 参数。
- **FR-17：** SDK MUST 在发出请求前校验：显式 `limit` 为 1 至 100 的整数，显式 `offset`
  为非负整数；非法值 MUST 抛出普通 `Error`，且不得发出 HTTP 请求。
- **FR-18：** `dataSources.getSyncLog(logId, options?)` MUST 调用
  `GET /api/v1/datasource/logs/{encodedLogId}` 并返回 `Promise<SyncLog>`。
- **FR-19：** `listSyncLogs` 返回空集合时 MUST 返回 `[]`。
- **FR-20：** SDK MUST 暴露运行态与全部终态，不得将 `partial` 合并为 `success`，不得将
  `canceled` 合并为 `failed`。
- **FR-21：** SDK MUST NOT 提供隐式轮询、固定轮询间隔或默认等待超时。调用方 MAY 使用
  `getSyncLog` 和 `AbortSignal` 实现自己的等待策略。

### 4.5 错误和权限

- **FR-22：** 非 2xx 响应及 `success: false` envelope MUST 继续转换为
  `WeKnoraApiError`，保留 `status`、`code`、`message` 和 `details`。
- **FR-23：** SDK MUST NOT 在客户端复制上游 RBAC。读取接口的 Viewer+、同步接口的
  Admin+ 权限由 WeKnora 执行，SDK 透传 401/403。
- **FR-24：** 对未知 DataSource、跨 Workspace DataSource、未知 Sync Log 或跨 Workspace
  Sync Log，SDK MUST 透传上游 403/404，不得返回空对象或空数组掩盖失败。
- **FR-25：** 动态 path segment MUST 使用 `encodePath`；query MUST 使用 `searchParams`。

## 5. 非功能需求

### 类型与兼容性

- **NFR-T1：** 公开类型 MUST 使用接口或字符串联合建模稳定字段；上游可扩展枚举字段应包含
  `| string`，避免上游增加连接器或状态时产生错误的封闭世界假设。
- **NFR-T2：** 时间字段保持 ISO 字符串类型；SDK 不分配 `Date` 对象。
- **NFR-T3：** JSON 配置、cursor 和 result 使用现有 `JsonObject`/`JsonValue`，不得使用
  `any`。
- **NFR-T4：** DataSource `config` 的类型 MUST 只包含 `type`、`resource_ids`、`settings`；
  不得包含 `credentials`。

### 安全

- **NFR-S1：** SDK 文档、类型、测试 fixture 和示例 MUST NOT 包含真实 credential secret。
- **NFR-S2：** DataSource 的 `credentials` 只表达逻辑字段 `credentials` 是否 configured，
  不得把它建模为 secret map。
- **NFR-S3：** Workspace 隔离继续由 `WeKnoraClient` 的不可变 `workspaceId` 与
  `X-Tenant-ID` 执行；DataSource 模块不得维护可变 Workspace 状态。

### 性能与可靠性

- **NFR-P1：** `list` MUST 只发出一次列表请求；不得为每项追加详情或日志请求。上游列表已
  提供 `latest_sync_log`。
- **NFR-P2：** `get`、`triggerSync`、`listSyncLogs` 和 `getSyncLog` 每次调用 MUST 各自只
  发出一个 HTTP 请求。
- **NFR-R1：** 所有请求都必须尊重现有 transport timeout、retry 配置和 `AbortSignal`。
- **NFR-R2：** SDK 不缓存 DataSource 或 Sync Log；每次查询结果以上游响应为准。

## 6. SDK 接口契约

```ts
import type { JsonObject } from "./types.js";

export type DataSourceSyncMode = "incremental" | "full" | string;
export type DataSourceStatus = "active" | "paused" | "error" | string;
export type DataSourceConflictStrategy = "overwrite" | "skip" | string;
export type SyncLogStatus =
  | "running"
  | "success"
  | "partial"
  | "failed"
  | "canceled"
  | string;

export interface DataSourceConfig {
  type: string;
  resource_ids?: string[];
  settings?: JsonObject;
}

export interface CredentialConfiguredState {
  configured: boolean;
}

export interface DataSourceCredentialsState {
  credentials: CredentialConfiguredState;
}

export interface SyncItemError {
  title?: string;
  code?: string;
  params?: Record<string, string>;
  message?: string;
}

export interface SyncResult {
  total?: number;
  created?: number;
  updated?: number;
  deleted?: number;
  skipped?: number;
  failed?: number;
  errors?: SyncItemError[];
  next_cursor?: JsonObject;
}

export interface SyncLog {
  id: string;
  data_source_id: string;
  tenant_id: number;
  status: SyncLogStatus;
  started_at: string;
  finished_at: string | null;
  items_total: number;
  items_created: number;
  items_updated: number;
  items_deleted: number;
  items_skipped: number;
  items_failed: number;
  error_message: string;
  result?: SyncResult | null;
  created_at: string;
  updated_at: string;
}

export interface DataSource {
  id: string;
  tenant_id: number;
  knowledge_base_id: string;
  name: string;
  type: string;
  config?: DataSourceConfig;
  sync_schedule: string;
  sync_mode: DataSourceSyncMode;
  status: DataSourceStatus;
  conflict_strategy: DataSourceConflictStrategy;
  sync_deletions: boolean;
  last_sync_at: string | null;
  last_sync_cursor?: JsonObject;
  last_sync_result?: SyncResult;
  error_message?: string;
  sync_log_retention_days: number;
  created_at: string;
  updated_at: string;
  total_items_synced: number;
  latest_sync_log?: SyncLog;
  credentials?: DataSourceCredentialsState;
}

export interface ListSyncLogsParams {
  limit?: number; // integer, 1..100; omitted => upstream default 10
  offset?: number; // non-negative integer; omitted => upstream default 0
}

export class DataSourcesApi {
  list(knowledgeBaseId: string, options?: RequestOptions): Promise<DataSource[]>;
  get(id: string, options?: RequestOptions): Promise<DataSource>;
  triggerSync(id: string, options?: RequestOptions): Promise<SyncLog>;
  listSyncLogs(
    id: string,
    params?: ListSyncLogsParams,
    options?: RequestOptions,
  ): Promise<SyncLog[]>;
  getSyncLog(logId: string, options?: RequestOptions): Promise<SyncLog>;
  // 另有 §6.1 生命周期方法（供给管线使用）
}

export class WeKnoraClient {
  readonly dataSources: DataSourcesApi;
}
```

实现 MAY 将上游 JSON `null` 建模为可选字段或 `null`，但必须与 fixture 中的实际响应一致，
且不得通过断言隐藏可能的 `null`。若 `last_sync_cursor` 的真实嵌套值超出 `JsonObject`，应使用
`JsonValue` 精确修正类型，而不是退回 `any`。

### 6.1 生命周期方法（供给管线）

供给管线（`apps/provisioning-daemon`）通过同一 `DataSourcesApi` 创建并维护 DataSource：

| SDK 方法 | HTTP | 路径 |
| --- | --- | --- |
| `create(input)` | POST | `/datasource` |
| `putCredentials(id, { access_token, refresh_token })` | PUT | `/datasource/:id/credentials` |
| `clearCredentials(id)` | DELETE | `/datasource/:id/credentials/credentials` |
| `pause(id)` | POST | `/datasource/:id/pause` |
| `resume(id)` | POST | `/datasource/:id/resume` |

这些方法同样透传上游错误、复用 `HttpClient` 与 Workspace 隔离，不改变 §4 的查找/同步语义。

## 7. HTTP 映射

| SDK 方法 | HTTP | 路径 | 响应 |
| --- | --- | --- | --- |
| `list` | GET | `/datasource?kb_id=...` | `DataSource[]` |
| `get` | GET | `/datasource/:id` | `DataSource` |
| `triggerSync` | POST | `/datasource/:id/sync` | 初始 `SyncLog` |
| `listSyncLogs` | GET | `/datasource/:id/logs?limit=&offset=` | `SyncLog[]` |
| `getSyncLog` | GET | `/datasource/logs/:log_id` | `SyncLog` |

表中路径相对于 SDK 默认 `api/v1` prefix。上游当前这些 handler 返回裸 JSON；现有
`HttpClient` 同时兼容裸响应和 `{ success, data }` envelope，因此模块不得另写解包逻辑。

## 8. 验收标准

### AC-1：按 Knowledge Base 列出

- **Given** Knowledge Base `kb/team` 有两个 DataSource
- **When** 调用 `client.dataSources.list("kb/team")`
- **Then** SDK 发出一次 `GET /api/v1/datasource?kb_id=kb%2Fteam`，返回两个原始 wire
  对象，且不追加详情或日志请求。

### AC-2：空列表

- **Given** Knowledge Base 没有 DataSource
- **When** 调用 `list`
- **Then** 返回 `[]`，不返回 `undefined` 或抛错。

### AC-3：按 ID 获取并脱敏

- **Given** 上游返回 DataSource，其 config 含资源设置且 credentials 状态为 configured
- **When** 调用 `get("ds/team")`
- **Then** 路径编码为 `ds%2Fteam`；返回类型可读取 config 和 configured 状态，但不存在可
  读取 credential secret 的类型路径。

### AC-4：触发是异步接受

- **Given** DataSource 可手动同步
- **When** 调用 `triggerSync`
- **Then** SDK 发送 body `{}` 的单次 POST，并立即返回 `status: "running"` 的 Sync Log；
  不发起日志轮询。

### AC-5：paused 仍可手动同步

- **Given** DataSource 状态为 `paused` 且上游接受手动同步
- **When** 调用 `triggerSync`
- **Then** SDK 发出请求并返回 Sync Log，不在客户端抛出状态校验错误。

### AC-6：查询同步日志

- **Given** DataSource 有 running 和 terminal 日志
- **When** 调用 `listSyncLogs("ds-1", { limit: 20, offset: 40 })`
- **Then** SDK 发出一次带 `limit=20&offset=40` 的 GET，并保留每条日志的精确 status 和
  计数字段。

### AC-7：默认分页由上游决定

- **Given** 未提供分页参数
- **When** 调用 `listSyncLogs("ds-1")`
- **Then** URL 不含 `limit` 或 `offset`，由上游使用 10/0 默认值。

### AC-8：分页前置校验

- **Given** `limit` 为 0、101、1.5 或 `offset` 为负数/小数
- **When** 调用 `listSyncLogs`
- **Then** SDK 抛出普通 `Error`，且 fetch 未被调用。

### AC-9：按日志 ID 获取终态

- **Given** Sync Log 已进入 `partial`
- **When** 调用 `getSyncLog("log/1")`
- **Then** SDK 请求编码后的日志路径并返回 `partial`，不映射为 `success` 或 `failed`。

### AC-10：错误透传

- **Given** 上游对任一方法返回 403、404 或 `success: false`
- **When** SDK 处理响应
- **Then** Promise reject `WeKnoraApiError`，保留可用的 status、code、message 和 details；
  不降级为空结果。

### AC-11：Workspace 上下文

- **Given** client 由 `withWorkspace(7)` 创建
- **When** 调用任一 DataSource 方法
- **Then** 请求携带 `X-Tenant-ID: 7`；模块不读取或改变其他 client 的 Workspace。

### AC-12：取消

- **Given** 调用方传入 `AbortSignal`
- **When** 请求前或请求中取消
- **Then** Promise 以取消错误结束；SDK 不将其包装成同步失败或继续发起请求。

## 9. 边界与错误场景

- **EC-1：** Knowledge Base ID、DataSource ID 和 Sync Log ID 包含 `/`、空格、`?` 或
  Unicode 时必须正确编码，不能改变路由层级。
- **EC-2：** `list` 缺少或使用未知 Knowledge Base ID 时，透传上游 400/404，不得退化为
  全 Workspace DataSource 列表。
- **EC-3：** `triggerSync` 入队失败时，上游返回错误；SDK 不返回先创建的 failed log 作为
  成功结果。
- **EC-4：** Sync Log 长时间保持 `running` 时，SDK 不自行判定超时终态。调用方的单次
  HTTP timeout 只约束查询请求，不代表同步任务失败。
- **EC-5：** `partial` 表示部分文档失败，`items_failed` 和 `result.errors` 仍必须可访问。
- **EC-6：** `canceled` 可能来自 DataSource/Knowledge Base 删除或任务去重；不得作为可自动
  重试的同步失败解释。
- **EC-7：** `latest_sync_log` 缺失时不追加查询；调用方需要完整历史时显式调用
  `listSyncLogs`。
- **EC-8：** 上游增加未知 DataSource 或 Sync Log 状态时，类型必须允许保留原字符串。
- **EC-9：** credentials metadata 缺失时代表上游未提供配置状态，不代表未配置；SDK 不得
  合成 `configured: false`。
- **EC-10：** `last_sync_at` 或 `finished_at` 为 `null` 时必须原样保留。

## 10. 测试与验证要求

`data-sources.test.ts` 覆盖 AC-1 至 AC-12。测试通过自定义
`fetch` 观察 method、URL、body、headers 和请求次数；不得以检查源文本替代行为验证。

验证命令：

1. `pnpm --filter @sjtu-knowledge/weknora-sdk test -- data-sources.test.ts`；
2. `pnpm --filter @sjtu-knowledge/weknora-sdk typecheck`；
3. `pnpm --filter @sjtu-knowledge/weknora-sdk build`；
4. 按仓库规则运行 `just fix`；若属于 substantial change，再运行 `just verify`。

## 11. 明确不在本阶段范围内

- DataSource connector types 与 metadata 查询；
- 外部资源发现与祖先解析；
- Cron 调度管理与 SDK 内置定时调度；
- SDK 内置 `waitUntilFinished`、轮询间隔、退避或超时策略；
- 强制 full sync、最大 item 数或服务端未暴露的同步参数；
- Web 应用页面、BFF 路由或用户交互；
- 修改 WeKnora 上游行为或数据库模型。

## 12. 一手来源

- [DataSource 开发文档](https://github.com/Tencent/WeKnora/blob/ffff3fe1815aeba0fe622dbc3affd053732d6008/docs/%E6%95%B0%E6%8D%AE%E6%BA%90%E5%AF%BC%E5%85%A5%E5%BC%80%E5%8F%91%E6%96%87%E6%A1%A3.md)
- [DataSource 路由与 RBAC](https://github.com/Tencent/WeKnora/blob/ffff3fe1815aeba0fe622dbc3affd053732d6008/internal/router/routes_infra.go)
- [DataSource HTTP handler](https://github.com/Tencent/WeKnora/blob/ffff3fe1815aeba0fe622dbc3affd053732d6008/internal/handler/datasource.go)
- [DataSource 与 Sync Log 类型](https://github.com/Tencent/WeKnora/blob/ffff3fe1815aeba0fe622dbc3affd053732d6008/internal/types/datasource.go)
- [脱敏后的 DataSource DTO](https://github.com/Tencent/WeKnora/blob/ffff3fe1815aeba0fe622dbc3affd053732d6008/internal/handler/dto/datasource.go)
- [异步同步业务实现](https://github.com/Tencent/WeKnora/blob/ffff3fe1815aeba0fe622dbc3affd053732d6008/internal/application/service/datasource_service.go)
- [官方前端 DataSource 调用](https://github.com/Tencent/WeKnora/blob/ffff3fe1815aeba0fe622dbc3affd053732d6008/frontend/src/api/datasource/index.ts)
