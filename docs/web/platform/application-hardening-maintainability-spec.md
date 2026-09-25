# 应用高优先级加固与可维护性改造规格

**规格编号：** SPEC-AHM-001
**Author:** Oh My Pi
**Date:** 2026-07-24
**Status:** Implemented（已实现；保留为行为契约）
**评审人：** 项目维护者
**适用范围：** `apps/web`、根工作区依赖与验证配置
**相关规格：**
[`tenant-knowledge-base-management-spec.md`](../knowledge/tenant-knowledge-base-management-spec.md)、
[`session-management-repair-spec.md`](../conversation/session-management-repair-spec.md)、
[`oauth-login-spec.md`](../../auth/oauth-login-spec.md)

## Context — 背景与目标

当前 Web 应用的租户隔离、应用会话、CSRF、资源归属和聊天回合持久化已有明确边界，
但审计确认仍有四组必须修复的问题。第一，文件上传服务只验证知识库归属，没有在调用上游上传前
强制 `owner | editor` 角色，违反既有的 viewer 只读契约。第二，生产依赖树仍解析出
`h3@1.15.3`，受到 SSE 字段换行注入和 TE.TE request smuggling 两个 high 级漏洞影响。

第三，OpenAI-compatible 流式生成只响应浏览器断连，没有服务端绝对超时和空闲超时；下游只要
保持连接就可能无限占用 HTTP、SSE、SQLite 活跃回合和 heartbeat 资源。第四，前端 Workspace
controller 集中管理多个领域，Solid Query Provider 又没有任何实际 query/mutation 消费者；同时
OAuth transaction 和应用会话缺少生产清理调度，过期数据会持续积累。

本规格定义一次干净切换：补齐上传授权、消除受影响的 `h3`、为生成流增加两级超时、拆分
Workspace controller、删除无效 Solid Query 集成，并建立有界、可观测的认证数据清理。实施不得
改变既有 Workspace、会话、上传、卡片、引用和文档预览的成功行为，除本规格明确规定的权限拒绝、
生成超时和数据生命周期行为外。

## 2. 已确认决策与术语

1. 文件上传的允许角色固定为 `owner`、`editor`；`viewer` 和未知角色均为只读。
2. 上传授权必须在 Workspace service 层执行，前端隐藏按钮和上游 WeKnora 授权均不能替代该检查。
3. 角色拒绝使用 `403 WORKSPACE_FORBIDDEN`，不得继续误报为 `CSRF_REJECTED`。
4. 生产依赖树不得包含任何 `<1.15.6` 的 `h3`；优先通过兼容的框架依赖升级解决，必要时允许使用
   根工作区的精确 pnpm override。
5. LLM 生成默认绝对超时为 120,000 ms，默认空闲超时为 30,000 ms；两者均可通过环境变量配置。
6. 服务端超时属于 provider failure：回合进入 `failed`，错误码为 `generation_timeout`，允许重试。
   浏览器断连或调用方主动 abort 仍属于 cancellation：回合进入 `cancelled`。
7. Controller 拆分是内部重构；`createWorkspaceController`、`WorkspaceApiClient` 和
   `WorkspaceController` 的导出位置及外部契约保持不变。
8. 继续使用单个 Solid store 作为 Workspace UI 的权威状态，不引入新的状态管理库。
9. Solid Query 当前未承载远程状态，本次直接删除，不迁移任何请求到 Solid Query。
10. 认证数据清理采用启动时执行加周期执行；每个 SQL 删除批次有固定上限，不执行单条无界删除。

术语：

- **绝对超时（absolute timeout）**：从发起 provider `fetch` 前开始计算，不因收到数据而重置的上限。
- **空闲超时（idle timeout）**：等待响应头或等待下一段非空响应字节的最长间隔；每次实际网络活动后重置。
- **调用方取消（caller cancellation）**：浏览器断连、Workspace 切换或 controller dispose 触发的 signal。
- **认证数据清理（auth maintenance）**：删除过期 OAuth transaction、撤销或过期应用会话的维护任务。
- **领域模块（domain module）**：只负责 Workspace lifecycle、sessions/chat、library、cards 或 citations
  中一个领域的 controller 内部模块。

## Functional Requirements — 功能需求

### 3.1 文件上传角色授权

- FR-1: `uploadKnowledgeFile` MUST 在任何知识库读取和上游上传调用之前，重新读取当前
  Workspace membership 并要求角色为 `owner` 或 `editor`。
- FR-2: `viewer`、未知角色、缺失 membership 和不属于目标 Workspace 的 membership
  MUST 被拒绝，且 MUST NOT 调用 `knowledgeBases.get` 或 `knowledge.upload`。
- FR-3: 通过角色校验后，服务端 MUST 在上传前验证目标知识库 ID 和 `tenant_id` 均属于
  当前 Workspace。
- FR-4: 上游上传成功后，服务端 MUST 验证返回记录的 `tenant_id`、
  `knowledge_base_id` 和 `type === "file"`，归属不匹配 MUST 作为 502 provider contract failure。
- FR-5: 角色拒绝 MUST 映射为 `403 WORKSPACE_FORBIDDEN`；CSRF Origin 失败仍 MUST 映射为
  `403 CSRF_REJECTED`，两者不得共享错误类型或错误码。
- FR-6: `owner` 和 `editor` 的现有上传成功响应、日志字段、文件状态轮询和前端状态行为
  MUST 保持不变。
- FR-7: service 层 MUST 具有 `owner`、`editor`、`viewer` 和未知角色的自动化回归测试；
  路由层 MUST 验证授权错误 envelope，不得只依赖 mock service 的成功路径。

### 3.2 `h3` 漏洞消除与依赖门禁

- FR-8: `pnpm-lock.yaml` 的生产可达依赖图 MUST NOT 包含 `h3@1.15.3` 或任何
  `<1.15.6` 的 `h3`。
- FR-9: 依赖修复 MUST 使用上游发布版本；MUST NOT 修改 `node_modules`、提交包源码补丁，
  或通过忽略 advisory 将检查伪装为通过。
- FR-10: 实施 SHOULD 优先升级兼容的 `@solidjs/start`、Vinxi 或其传递依赖。若当前兼容版本
  仍错误解析旧 `h3`，MAY 在根 `package.json` 使用精确到安全 patch 的 pnpm override；override
  MUST 通过完整 Web 测试与 production build。
- FR-11: `just verify` MUST 执行 `pnpm audit --prod --audit-level high`，并在任一生产 high
  或 critical advisory、审计命令失败或 registry 返回不可判定结果时以非零状态结束。
- FR-12: 修复后 `pnpm why h3` MUST 只列出 `>=1.15.6` 的版本，且
  `pnpm audit --prod --audit-level high` MUST 以零状态结束。
- FR-13: 依赖更新 MUST NOT 改变应用路由、SSE envelope、静态资源服务或 Node 26 运行约束。

### 3.3 LLM 流式生成绝对与空闲超时

- FR-14: answer generator MUST 同时执行绝对超时和空闲超时；只提供调用方 signal 不符合要求。
- FR-15: `OPENAI_GENERATION_TIMEOUT_MS` MUST 配置绝对超时，缺失时默认 120,000 ms；允许范围
  为 10,000–600,000 ms。
- FR-16: `OPENAI_GENERATION_IDLE_TIMEOUT_MS` MUST 配置空闲超时，缺失时默认 30,000 ms；
  允许范围为 1,000–120,000 ms，且 MUST 小于或等于有效绝对超时。
- FR-17: 环境变量 MUST 是无前后空白的十进制正整数。缺失使用默认值；空字符串、非数字、
  小数、越界值或 idle 大于 absolute MUST 在发起 provider 请求前抛出 `AnswerConfigurationError`。
- FR-18: 绝对超时 MUST 在调用 provider `fetch` 之前启动，并覆盖等待响应头、读取 SSE、
  解析 `[DONE]` 和关闭 reader 的整个 provider 交互。
- FR-19: 空闲超时 MUST 在调用 provider `fetch` 之前启动；收到响应头后重置，并在每次
  `reader.read()` 返回非空字节时重置。空读取、本地 JSON 解析和向浏览器发送 heartbeat MUST NOT
  重置 provider 空闲超时。
- FR-20: 即使 provider 持续发送数据，绝对超时到达后仍 MUST 终止生成。
- FR-21: 调用方 signal、绝对超时和空闲超时中的任一个终止时，generator MUST abort
  provider fetch、取消仍活动的 reader、释放 reader lock，并清除全部 timeout。
- FR-22: generator MUST 以可判别类型报告服务端超时，至少包含
  `kind: "absolute" | "idle"` 和对应 `timeoutMs`；服务端超时 MUST NOT 被归类为调用方 `AbortError`。
- FR-23: Chat service 捕获任一生成超时后 MUST 将 turn 终止为 `failed`，持久化
  `error_code = "generation_timeout"`，并发送 retryable 的终端 SSE error。
- FR-24: 超时错误的公共消息 MUST 为稳定、无 provider 细节的用户可读消息；日志 MUST
  包含 `failure_stage=generation`、`timeout_kind`、`timeout_ms` 和 duration，MUST NOT 包含 API key、
  Authorization header、完整 prompt 或响应正文。
- FR-25: 调用方主动取消 MUST 保持现有行为：turn 进入 `cancelled`，不被持久化为
  `generation_timeout`，也不发送误导性的 provider timeout error。
- FR-26: 超时前产生但尚未完成的 assistant 内容 MUST NOT 写入 `chat_messages`；既有 user
  message 和 failed turn MUST 保留，用于恢复和明确失败状态。
- FR-27: 成功收到 `[DONE]` 后 MUST 在 stream iterator 完成前清除 timeout；其后任何 timer
  MUST NOT 再 abort 已完成请求或修改 turn 状态。

### 3.4 Workspace controller 领域拆分

- FR-28: `apps/web/src/features/workspace/createWorkspaceController.ts` MUST 保留
  `WorkspaceApiClient`、`WorkspaceController` 和 `createWorkspaceController` 的现有导出路径与调用方式。
- FR-29: 重构后 MUST 继续只有一个 Solid store 作为 `WorkspaceState` 权威来源；领域模块
  MUST NOT 各自复制 Workspace、session、file、upload 或 card 状态。
- FR-30: controller 内部 MUST 至少分离以下职责：
  1. Workspace 初始化、切换、generation 和共享生命周期；
  2. session 加载、选择、CRUD、聊天流与 stream cancellation；
  3. knowledge base、文件、上传、轮询和文档预览；
  4. cards 加载、创建和排序；
  5. citation 映射、激活和清理。
- FR-31: composition root MAY 组装领域模块并暴露统一 `WorkspaceController`，但 MUST NOT
  重新实现领域业务逻辑。
- FR-32: 所有领域模块 MUST 通过显式内部 context 接收 `state`、`setState`、API client、
  generation/资源注册表和共享 guards；MUST NOT import composition root，且模块依赖图 MUST 无环。
- FR-33: Workspace 切换和 `dispose()` MUST 继续取消失效 chat stream、upload、poll timer
  和 document request，并阻止 stale completion 写入当前 Workspace。
- FR-34: controller 的所有现有公共方法、返回值、错误状态、并发语义、上传顺序和引用行为
  MUST 保持可观察兼容。
- FR-35: 重构完成后 composition root MUST 不超过 400 个物理代码行；任一 controller
  领域模块 MUST 不超过 500 个物理代码行。空行和 import 计入该上限，生成文件不参与统计。
- FR-36: 跨领域共享 helper MUST 只有一个权威实现；为满足行数限制而复制 mapping、guard、
  cancellation 或 state patch 逻辑不合格。

### 3.5 删除无效 Solid Query 集成

- FR-37: `@tanstack/solid-query` MUST 从 `apps/web/package.json` 的直接依赖中删除。
- FR-38: App root MUST 删除 `QueryClient` 和 `QueryClientProvider`，并保持 `MetaProvider`、
  Router、Suspense、SSR 和 hydration 的现有层级语义。
- FR-39: 若工作区没有其他消费者，lockfile MUST 不再包含 `@tanstack/solid-query` 及其仅由
  该依赖引入的包。
- FR-40: 本次 MUST NOT 引入替代 query/state 依赖，也 MUST NOT 借机迁移 controller API。

### 3.6 OAuth transaction 与应用会话数据清理

- FR-41: 系统 MUST 提供单一认证 maintenance 操作，使用显式 `now` 执行 OAuth transaction
  和应用会话清理，并返回每类删除数量及是否仍可能存在 backlog。
- FR-42: maintenance MUST 删除 `expires_at <= now` 的 OAuth transaction；是否已消费不得
  延长 transaction 生命周期。
- FR-43: maintenance MUST 删除 `revoked_at IS NOT NULL` 或 `idle_expires_at <= now` 的应用
  会话。由于 idle expiry 永不晚于 absolute expiry，该条件必须覆盖绝对过期会话。
- FR-44: maintenance MUST NOT 删除 `revoked_at IS NULL AND idle_expires_at > now` 的活动会话。
- FR-45: 每条 DELETE 语句 MUST 最多删除 500 行；单次 maintenance 对每张表 MUST 最多执行
  10 个删除批次。达到上限时返回 `backlog: true`，不得继续无界循环。
- FR-46: production server MUST 在数据库迁移校验通过后、开始接受请求前执行一次 maintenance，
  此后每 60 分钟执行一次。若返回 backlog，下一次重试 MUST 在 60 秒内执行。
- FR-47: 周期 timer MUST 使用 `unref()` 或等价机制，且服务停止/测试 teardown 时 MUST 可清理；
  importing auth modules MUST NOT 隐式启动重复 timer。
- FR-48: cleanup 失败 MUST 记录稳定事件并保留下一次重试机会；单次 cleanup 失败 MUST NOT
  删除未匹配记录、部分修改 session 内容或导致已启动服务退出。
- FR-49: 每次 maintenance MUST 记录 duration、OAuth 删除数、session 删除数、backlog 和结果；
  日志 MUST NOT 包含 user ID、session ID、transaction ID、token hash、密文或 Cookie。
- FR-50: schema MUST 为全局 `idle_expires_at` 清理和 revoked session 清理提供匹配索引；
  现有 OAuth `expires_at` 索引 MUST 保留。索引变更 MUST 通过 committed Drizzle migration 部署。
- FR-51: cleanup MUST 与 session resolve/revoke 和 OAuth consume 并发安全：重复执行删除结果幂等，
  已删除记录继续表现为无效凭据，活动记录不得因竞态被删除。
- FR-52: cleanup 是物理删除，不建立归档表，不保留 token 密文副本，也不向外部系统发送行级数据。

## Non-Functional Requirements — 非功能需求

### 4.1 安全

- **NFR-SEC-1：** 上传授权检查 MUST 在任何可泄露知识库存在性或产生写入的上游调用前完成。
- **NFR-SEC-2：** production dependency audit 中 high 或 critical 漏洞数 MUST 为 0；发布不得使用 audit
  ignore 绕过本规格列出的 h3 advisories。
- **NFR-SEC-3：** provider timeout 和 cleanup 日志 MUST 满足现有日志脱敏规则，不新增凭据、prompt、
  response body 或行级认证标识。
- **NFR-SEC-4：** 清理后的 OAuth token hash、state hash、nonce ciphertext、应用会话 token hash 和
  token ciphertext MUST 不再存在于应用数据库中。

### 4.2 可靠性与资源边界

- **NFR-REL-1：** 每次 generator stream 的终止路径——成功、provider error、绝对超时、空闲超时、
  调用方取消——MUST 释放 reader、abort/关闭 provider 请求并清理所有 timer。
- **NFR-REL-2：** 生成超时后 1 秒内，turn MUST 已进入 `failed` 且 SSE iterator MUST 结束；该要求使用
  fake timer/受控 stream 测试，不依赖真实 provider。
- **NFR-REL-3：** maintenance 重复执行 MUST 幂等；第二次以相同 `now` 执行时删除数 MUST 为 0，
  除非两次调用之间新增了已过期记录。
- **NFR-REL-4：** controller 重构后，现有 stale request、Workspace A→B→A、上传轮询、stream abort 和
  dispose 回归测试 MUST 全部继续通过。

### 4.3 性能与可维护性

- **NFR-PERF-1：** timeout 机制每个生成请求最多使用一个绝对 timer 和一个当前空闲 timer；MUST NOT
  为每个 SSE delta 累积未清理 timer。
- **NFR-PERF-2：** maintenance 每条删除语句最多处理 500 行，并使用 expiry/revocation 索引选择候选行；
  MUST NOT 对活动 session 表执行无约束全表删除。
- **NFR-MAINT-1：** controller 领域边界、composition root 行数和单模块行数 MUST 满足 FR-30、
  FR-35 和 FR-36。
- **NFR-MAINT-2：** 删除 Solid Query 后，客户端 production bundle MUST 不再包含其运行时代码。

### 4.4 兼容性与质量门禁

- **NFR-COMP-1：** 除 `WORKSPACE_FORBIDDEN` 和 `generation_timeout` 两个明确新增错误语义外，既有 HTTP、
  SSE、controller 和数据库业务契约 MUST 保持兼容。
- **NFR-COMP-2：** 实施完成必须通过 `just fix`、相关 focused Vitest、`pnpm typecheck` 和 `just verify`。
- **NFR-COMP-3：** `just verify` MUST 同时证明 production audit、SDK/Web 测试、TypeScript、Biome 和
  production build 通过。

### 4.5 可访问性

- **NFR-A11Y-1：** N/A——本规格不新增或改变 UI 控件；既有错误展示和键盘行为必须保持不变。

## Acceptance Criteria — 验收标准

### AC-1: viewer 上传在上游访问前被拒绝 (FR-1、FR-2、FR-5、FR-7、NFR-SEC-1)

- **Given** 当前主体在 Workspace A 的 membership 角色为 `viewer`
- **When** 调用 A 中知识库 K 的上传接口
- **Then** 返回 `403 WORKSPACE_FORBIDDEN`，且 `knowledgeBases.get` 与 `knowledge.upload` 均未调用。

### AC-2: 未知或缺失角色拒绝 (FR-2、FR-5)

- **Given** `auth.me()` 不含目标 membership，或角色为未知字符串
- **When** 调用上传
- **Then** 返回同一 `403 WORKSPACE_FORBIDDEN`，不泄露 K 是否存在，也不调用上游知识库接口。

### AC-3: owner/editor 上传成功及归属复核 (FR-3、FR-4、FR-6)

- **Given** 当前主体为 `owner` 或 `editor`，且 K 与上传返回记录均属于 Workspace A
- **When** 上传一个文件
- **Then** 调用顺序为角色校验、K 归属校验、上传、返回归属校验，并保持现有 201 response。
- **And** 返回 tenant、KB 或 type 任一不匹配时响应为 502，且不把该记录加入前端目录。

### AC-4: CSRF 与业务授权错误分离 (FR-5)

- **Given** 两个请求分别因 Origin 不可信和 viewer 权限不足失败
- **When** 路由映射错误
- **Then** 前者为 `403 CSRF_REJECTED`，后者为 `403 WORKSPACE_FORBIDDEN`。

### AC-5: 生产依赖不存在脆弱 h3 (FR-8、FR-9、FR-10、FR-12、FR-13、NFR-SEC-2)

- **Given** 从干净 lockfile 执行 `pnpm install`
- **When** 执行 `pnpm why h3` 和 `pnpm audit --prod --audit-level high`
- **Then** 所有 h3 版本均 `>=1.15.6`，不出现 `1.15.3`，audit 以 0 结束。

### AC-6: 依赖门禁阻止 high 漏洞 (FR-11、NFR-COMP-3)

- **Given** production audit 返回 high/critical advisory 或命令失败
- **When** 执行 `just verify`
- **Then** verify 以非零状态结束；audit 成功且无 high/critical 时继续其余质量检查。

### AC-7: 等待响应头触发空闲超时 (FR-14、FR-19、FR-21、FR-22)

- **Given** provider fetch 在空闲阈值内不返回响应头
- **When** fake clock 到达 idle timeout
- **Then** provider signal 被 abort，抛出 kind 为 `idle` 的 timeout error，所有 timer 被清理。

### AC-8: 响应流停顿触发空闲超时 (FR-19、FR-21、FR-23、FR-24、FR-26、NFR-REL-2)

- **Given** provider 已返回 200 并发送一个 delta，随后不再发送字节
- **When** 到达 idle timeout
- **Then** reader 被取消并释放，turn 在 1 秒内进入 `failed/generation_timeout`，SSE 发出 retryable error
  后结束，partial assistant 不持久化。

### AC-9: 网络活动重置空闲超时 (FR-19、FR-27)

- **Given** provider 在每次 idle 阈值到达前发送非空数据并最终发送 `[DONE]`
- **When** generator 消费完整流
- **Then** 不触发 idle timeout，正常返回全部 delta，完成后不存在活动 timeout。

### AC-10: 持续活动仍受绝对超时约束 (FR-18、FR-20、FR-22、FR-23)

- **Given** provider 持续发送非空字节但不发送 `[DONE]`
- **When** 到达 absolute timeout
- **Then** 生成以 `absolute` timeout 终止，turn 为 `failed/generation_timeout`，且不被分类为 cancelled。

### AC-11: 调用方取消保持 cancellation (FR-21、FR-25)

- **Given** 生成尚未结束
- **When** 浏览器断连或 controller abort 调用方 signal
- **Then** provider 和 reader 被终止，turn 为 `cancelled`，不持久化 `generation_timeout`，不产生 timeout 日志字段。

### AC-12: 超时配置校验 (FR-15、FR-16、FR-17)

- **Given** 环境变量分别缺失、合法、非整数、越界或 idle 大于 absolute
- **When** 创建 generator
- **Then** 缺失时使用 120,000/30,000，合法值被采用，其余输入在 fetch 前抛出
  `AnswerConfigurationError`。

### AC-13: controller 公共契约与行为兼容 (FR-28、FR-29、FR-33、FR-34)

- **Given** 现有 `WorkspacePage` 和 controller test suite 不改变调用方式
- **When** 使用拆分后的 controller 执行初始化、A→B→A、session/chat、upload/poll、cards、preview 和 citation
- **Then** 所有既有行为测试通过，失效异步结果不写入当前 Workspace，dispose 后没有活动资源。

### AC-14: controller 领域边界可验证 (FR-30、FR-31、FR-32、FR-35、FR-36)

- **Given** 重构后的源码
- **When** 检查模块依赖、职责和物理行数
- **Then** composition root 不超过 400 行、单领域模块不超过 500 行、无循环 import、无共享逻辑复制，
  且五个规定职责均有唯一所属模块。

### AC-15: Solid Query 完整删除 (FR-37、FR-38、FR-39、FR-40)

- **Given** 安装更新后的 workspace
- **When** 搜索依赖、源码和 production bundle
- **Then** 不存在 Solid Query 直接依赖、Provider/import 或运行时代码，App SSR/hydration 与路由测试仍通过。

### AC-16: OAuth transaction 清理 (FR-41、FR-42、FR-45、FR-52、NFR-REL-3)

- **Given** 数据库包含过期未消费、过期已消费和未过期 transaction
- **When** 以固定 `now` 执行 maintenance
- **Then** 仅删除两类过期记录，每条语句不超过 500 行；再次执行删除数为 0。

### AC-17: 应用会话清理不影响活动会话 (FR-43、FR-44、FR-50、FR-51、FR-52)

- **Given** 数据库包含 revoked、idle-expired、absolute-expired 和有效 session
- **When** maintenance 与一次有效 session resolve 并发执行
- **Then** revoked/expired 记录最终被删除，有效 session 保留且仍能 resolve；查询使用清理索引。

### AC-18: 清理调度有界且可恢复 (FR-45、FR-46、FR-47、FR-48、FR-49)

- **Given** 待删除数据超过单次 5,000 行，且一次周期执行模拟数据库失败
- **When** server 启动并运行 maintenance scheduler
- **Then** 单次每表最多删除 5,000 行并报告 backlog，60 秒内重试；失败被脱敏记录且后续周期继续，
  timer 不阻止进程退出。

## Edge Cases — 边界情况与错误场景

- EC-1: `auth.me()` 返回重复目标 membership 时，只有明确允许角色才能上传；不得通过任一未知或
  较低角色提升权限。实现 SHOULD 将重复 membership 视为 provider contract error，而不是任选其一。
- EC-2: 角色校验通过后 membership 被上游并发撤销时，上游 401/403 按既有 provider error 契约返回；
  应用不得把失败改写为成功或重试写操作。
- EC-3: owner/editor 上传返回跨 tenant、跨 KB 或非 file 记录时，应用返回 502 且不暴露该记录详情。
- EC-4: 依赖升级导致多个安全 h3 patch 共存是允许的，但任一 `<1.15.6` 实例均导致验收失败。
- EC-5: audit registry 不可达或返回无法解析的结果时，安全状态不可判定，门禁必须失败而不是跳过。
- EC-6: provider 在 response headers 前挂起，idle timeout 必须生效。
- EC-7: provider 返回非 2xx 后，现有 provider status error优先；不得等待超时覆盖已知错误。
- EC-8: provider 发送空 `Uint8Array`、本地 SSE heartbeat 或 JSON 解析耗时，不得重置网络 idle timer。
- EC-9: caller abort 与 timeout 同一时刻发生时，以最先被观察并记录的原因作为唯一终态；turn
  只能执行一次终止写入。
- EC-10: timeout 后 `reader.cancel()` 再次抛错时，原 timeout 类型和 turn 终态必须保留，cleanup
  错误只能作为附加日志上下文。
- EC-11: controller 在 upload poll 与 chat stream 同时活动时切换 Workspace，两个领域模块必须
  共享同一 generation/lifecycle 判断，不得只取消其中一种资源。
- EC-12: 删除 Query Provider 后 SSR 每请求不得创建新的无消费者 cache，也不得引入全局 singleton。
- EC-13: maintenance 与 OAuth consume 竞争同一已过期 transaction 时，结果只能是 expired/invalid，
  不得成功消费过期记录。
- EC-14: cleanup batch 中途失败时，已提交批次可以保持删除；未执行批次必须保留，下一轮可安全重试。
- EC-15: 系统时钟向后移动不得复活已经物理删除或 revoked 的凭据；maintenance 使用每次调用捕获的
  单一 `now`，不得在一个批次中反复读取不同时间。

## API Contracts — API 与内部契约

### 7.1 公共 JSON envelope

```ts
interface ApiSuccess<T> {
  success: true;
  data: T;
}

interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}
```

### 7.2 文件上传

`POST /api/knowledge-bases/:knowledgeBaseId/documents?workspace_id=:workspaceId`

成功契约保持现状：

```ts
type UploadKnowledgeFileResponse = ApiSuccess<KnowledgeFileStatus>; // HTTP 201
```

本规格相关错误：

| HTTP | code | retryable | 条件 |
| --- | --- | --- | --- |
| 401 | `AUTH_REQUIRED` / `AUTH_EXPIRED` | false | 应用会话无效 |
| 403 | `CSRF_REJECTED` | false | Origin 不可信 |
| 403 | `WORKSPACE_FORBIDDEN` | false | membership 角色不允许写入 |
| 404 | `WORKSPACE_NOT_FOUND` | false | 当前主体无目标 membership |
| 404 | `KNOWLEDGE_BASE_NOT_FOUND` | false | 通过角色校验后 KB 不属于 Workspace |
| 502 | `PROVIDER_ERROR` | true | 上游返回记录归属或形状无效 |

业务授权错误应使用独立类型：

```ts
class WorkspaceAuthorizationError extends Error {
  readonly code = "WORKSPACE_FORBIDDEN";
  readonly status = 403;
}
```

### 7.3 Answer generator

```ts
type AnswerTimeoutKind = "absolute" | "idle";

interface AnswerGenerationTimeoutConfig {
  absoluteTimeoutMs: number;
  idleTimeoutMs: number;
}

class AnswerGenerationTimeoutError extends Error {
  readonly code = "generation_timeout";
  readonly kind: AnswerTimeoutKind;
  readonly timeoutMs: number;
}

interface AnswerGeneratorOptions {
  signal?: AbortSignal; // caller cancellation only
}

interface AnswerGenerator {
  stream(
    input: AnswerGenerationInput,
    options?: AnswerGeneratorOptions,
  ): AsyncIterable<string>;
}
```

内部 timeout signal 可以与 caller signal 组合，但实现必须保留来源，保证
`AnswerGenerationTimeoutError` 与 caller `AbortError` 可区分。

### 7.4 聊天 SSE timeout error

```ts
interface GenerationTimeoutEvent {
  turn_id: string;
  code: "generation_timeout";
  message: "回答服务响应超时，请重试。";
  retryable: true;
}
```

事件编码保持现有形式：

```text
event: error
data: {"turn_id":"...","code":"generation_timeout","message":"回答服务响应超时，请重试。","retryable":true}

```

### 7.5 Controller 内部组合契约

外部 `WorkspaceController` 与 `WorkspaceApiClient` 继续以
`createWorkspaceController.ts` 当前导出为权威，不新增第二个公共入口。领域模块共享最小内部 context：

```ts
interface WorkspaceControllerContext {
  readonly state: WorkspaceState;
  readonly setState: SetStoreFunction<WorkspaceState>;
  readonly client: WorkspaceApiClient;
  readonly lifecycle: {
    isDisposed(): boolean;
    activeGeneration(): number;
    workspaceIndex(id: WorkspaceId): number;
  };
  readonly resources: WorkspaceResourceRegistry;
}

interface WorkspaceControllerDomain<TMethods> {
  readonly methods: TMethods;
  dispose?(): void;
}
```

具体内部文件名可以按现有目录约定调整，但职责、单一 store、无环依赖和行数边界不可调整。

### 7.6 认证 maintenance

```ts
interface AuthMaintenanceResult {
  oauthTransactionsDeleted: number;
  appSessionsDeleted: number;
  backlog: boolean;
}

interface AuthMaintenanceOptions {
  now: Date;
  batchSize?: 500;      // production 固定为 500；测试可注入更小值
  maxBatches?: 10;      // production 固定为 10；测试可注入更小值
}

function runAuthMaintenance(options: AuthMaintenanceOptions): AuthMaintenanceResult;

interface AuthMaintenanceScheduler {
  start(): Promise<void>; // 启动清理完成后才 resolve
  stop(): void;
}
```

maintenance 没有公共 HTTP endpoint；不得暴露手工远程触发接口。

## Data Models — 数据模型与迁移

### 8.1 `app_oauth_transactions`

| 字段 | 类型 | 清理约束 |
| --- | --- | --- |
| `id` | text PK | 只用于批量候选选择，不记录到 maintenance 日志 |
| `token_hash` | text unique | 记录删除后物理移除 |
| `state_hash` | text | 记录删除后物理移除 |
| `nonce_ciphertext` | text | 记录删除后物理移除 |
| `created_at` | ISO-8601 text | 不决定保留期 |
| `expires_at` | ISO-8601 text | `<= now` 时可删除；保留 `ix_app_oauth_transactions_expires_at` |
| `consumed_at` | ISO-8601 text nullable | 不得延长 `expires_at` |

### 8.2 `app_auth_sessions`

| 字段 | 类型 | 清理约束 |
| --- | --- | --- |
| `id` | text PK | 只用于批量候选选择，不记录到 maintenance 日志 |
| `token_hash` | text unique | session 删除后物理移除 |
| `user_id` | text | session 删除后物理移除 |
| `access_token_ciphertext` | text | revoke 时清空；session 删除后物理移除 |
| `refresh_token_ciphertext` | text | revoke 时清空；session 删除后物理移除 |
| `idle_expires_at` | ISO-8601 text | `<= now` 时可删除；新增全局清理索引 |
| `absolute_expires_at` | ISO-8601 text | 由 `idle_expires_at <= absolute_expires_at` 不变量覆盖 |
| `revoked_at` | ISO-8601 text nullable | 非 null 时可删除；新增清理索引 |

必须通过新 Drizzle migration 增加：

```sql
CREATE INDEX ix_app_auth_sessions_idle_expires_at
  ON app_auth_sessions (idle_expires_at);
CREATE INDEX ix_app_auth_sessions_revoked_at
  ON app_auth_sessions (revoked_at);
```

实现 MAY 使用 partial index 优化 revoked 查询，但迁移后的索引名称、启动 schema 校验和测试 fixture
必须保持一致。不得删除现有 token、user expiry 或 OAuth expiry 索引。

### 8.3 其他数据

- `chat_turns.error_code` 已可存储 `generation_timeout`，不新增列。
- controller 和 Solid Query 删除不需要数据迁移。
- h3 修复只更新 manifest/lockfile，不改变数据库。

## 9. 实施顺序与测试追踪

### 阶段 A：安全阻断项

1. 为 Workspace 业务授权建立独立错误类型和错误映射。
2. 先补 viewer/unknown-role failing tests，再为上传 service 增加角色校验。
3. 更新依赖解析并加入 production audit 门禁。
4. 运行上传 focused tests、`pnpm why h3`、production audit、typecheck 和 build。

### 阶段 B：生成资源边界

1. 为 timeout 配置解析、等待响应头、流停顿、持续活动和 caller cancellation 编写 fake-timer tests。
2. 实现可判别 timeout 和 reader/fetch cleanup。
3. 更新 Chat service 的 failed/cancelled 分类、持久化、日志和 SSE error。
4. 运行 generator、Chat service、messages route 和 server integration focused tests。

### 阶段 C：内部可维护性

1. 在不改变公共导出的前提下提取 controller context 与领域模块。
2. 每提取一个领域即运行 controller focused tests；不得暂时引入兼容 re-export 或第二套 store。
3. 删除 Solid Query Provider、直接依赖与无用 lockfile 项。
4. 验证行数边界、无环 import、SSR、hydration 和 production bundle。

### 阶段 D：认证数据生命周期

1. 增加 schema 索引 migration，并同步启动 schema 校验和测试 fixture。
2. 为有界 cleanup、幂等、活动 session 保留、backlog 和失败恢复编写数据库测试。
3. 实现单一 maintenance 操作和显式 scheduler lifecycle。
4. 运行迁移、auth session、OAuth transaction 和 production startup focused tests。

### 阶段 E：完整门禁

必须依次证明：

```sh
just fix
pnpm --filter @sjtu-knowledge/web run typecheck
pnpm --filter @sjtu-knowledge/web run test
pnpm why h3
pnpm audit --prod --audit-level high
just verify
```

测试追踪最低要求：

| 需求组 | 主要测试位置 |
| --- | --- |
| FR-1–FR-7 | `server/weknora/client.test.ts`、上传 route test、`validation.test.ts` |
| FR-8–FR-13 | `just verify`、`pnpm why h3`、production build |
| FR-14–FR-27 | `server/chat/generator.test.ts`、`service.test.ts`、messages route/integration tests |
| FR-28–FR-36 | `createWorkspaceController.test.ts`、Workspace page tests、静态边界检查 |
| FR-37–FR-40 | App/Home SSR tests、production build 与 bundle/lockfile 检查 |
| FR-41–FR-52 | OAuth transaction、app session、startup/maintenance focused tests |

## Out of Scope — 明确不在范围内

- OS-1: 不在本规格中增加上传请求体或文件大小限制；该问题需要独立的流式 multipart/gateway 规格。
- OS-2: 不增加登录或 OAuth rate limit；需要结合部署拓扑和共享存储单独设计。
- OS-3: 不配置 SQLite WAL、不迁移 PostgreSQL，也不改变聊天/Workspace 数据模型。
- OS-4: 不新增 CSP、HSTS 或其他统一安全响应头。
- OS-5: 不处理 production audit 中与本次依赖更新无关的 moderate/low advisory；但任何 high/critical
  仍由新门禁阻断。
- OS-6: 不增加 provider 自动重试、模型 fallback、请求排队或续写 partial assistant；超时后由用户重试。
- OS-7: 不改变 retrieval timeout、WeKnora SDK 默认 timeout 或浏览器 SSE heartbeat 周期。
- OS-8: 不优化 `LibraryPanel` 分组/排序，不拆分其他 UI 组件；本次只拆 Workspace controller。
- OS-9: 不把远程状态迁移到 Solid Query，也不引入替代 query/cache/state 库。
- OS-10: 不建立认证数据归档、审计副本或远程 cleanup endpoint。
- OS-11: 不改变现有 session 7 天 idle、30 天 absolute 或 OAuth transaction 10 分钟 TTL。

## 11. 完成定义与审批门槛

只有同时满足以下条件才可将规格实施标记为完成：

1. AC-1 至 AC-18 均有自动化测试或明确命令证据且全部通过；
2. 所有 FR 和 NFR 均能追踪到验收标准、测试或质量门禁；
3. production 依赖树不再包含 `h3@1.15.3` 或其他 `<1.15.6` h3；
4. viewer 上传在任何知识库访问前被服务端拒绝；
5. LLM stream 的成功、provider error、absolute timeout、idle timeout 和 caller cancellation 均有唯一终态；
6. controller 领域与行数边界成立，公共 API 和全部现有行为测试保持兼容；
7. Solid Query 运行时代码和直接依赖已删除；
8. auth maintenance 有界、幂等、可调度、可停止，并通过 committed migration 使用清理索引；
9. `just verify` 包含 production audit 并完整通过。

本规格保持 **In Review**。项目维护者将状态改为 **Approved** 后方可开始实施；实现中发现需要改变
公共 API、TTL、timeout 默认值、清理保留规则或 controller 公共接口时，必须先修订并重新评审本规格。
