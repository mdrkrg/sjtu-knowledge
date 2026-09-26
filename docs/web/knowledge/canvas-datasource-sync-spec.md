# SPEC：同步 Canvas 数据源

- 状态：Implemented（已实现；保留为行为契约）
- 日期：2026-07-29
- 适用范围：Web 应用、WeKnora DataSource SDK 消费层
- 依赖：已批准的 WeKnora SDK DataSource 查找与同步规格、Workspace 切换与租户隔离边界

## Problem Statement

课程资料维护者已经可以在 WeKnora 中配置 Canvas DataSource，但当前 Web 应用没有入口帮助用户进入配置页，也不能从当前 Workspace 一次性触发这些 DataSource 的手动同步。用户只能离开应用逐个查找并操作 DataSource，无法确认哪些 Canvas DataSource 已启动同步、哪些已在运行、哪些因状态或错误被跳过。

该能力必须遵守现有 Workspace 隔离：浏览器中的活动 Workspace 只声明操作目标，不构成授权；服务端必须重新验证请求 Workspace、成员身份和写权限。同步是异步接受操作：WeKnora 返回 `running` Sync Log 只表示任务已入队，不表示 Canvas 内容已经完成同步。

## Solution

在 Workspace 顶栏、账户菜单左侧增加“同步 Canvas”下拉菜单，向具备写权限的成员提供两个操作：

- “配置数据源”：在安全的新标签页中打开部署方配置的 WeKnora DataSource 完整页面 URL；未配置入口时保留但禁用该菜单项，并明确说明配置缺失。
- “立即同步”：扫描当前 Workspace 的全部 Knowledge Base，查找 `type === "canvas"` 且 `status === "active"` 的 DataSource，跳过已有 `running` Sync Log 的项，并以有限并发触发其异步手动同步。

服务端采用尽力执行语义。单个 Knowledge Base 扫描失败或单个 DataSource 启动失败不阻断其他项。请求在所有可执行同步均被接受或失败后返回汇总计数，不轮询最终同步状态。顶栏按 Workspace 隔离展示本次页面会话中的最近状态，避免切换 Workspace 后结果错位。

## User Stories

1. As a Workspace owner, I want a visible “同步 Canvas” control, so that I can refresh Canvas content without leaving the current workflow.
2. As a Workspace admin, I want the same Canvas synchronization capability as the owner, so that routine content maintenance does not depend on one person.
3. As a Workspace contributor, I want to trigger synchronization for content I am allowed to maintain, so that writable Workspace operations remain consistent.
4. As a Workspace viewer, I do not want to see a synchronization control I cannot use, so that the interface does not advertise unauthorized mutations.
5. As a writable Workspace member, I want “配置数据源” and “立即同步” grouped under one menu, so that configuration and execution are easy to discover but not easy to confuse.
6. As a user configuring Canvas, I want the WeKnora DataSource page to open in a new tab, so that my current Workspace state remains available.
7. As a user opening WeKnora, I want the new page isolated from the original application, so that the external page cannot control the opener window.
8. As a user in a deployment without a configured DataSource page URL, I want the configuration action disabled with an explanation, so that I do not encounter an empty or incorrect page.
9. As a deployment operator, I want to provide the complete WeKnora DataSource page URL independently from the API base URL, so that UI routing is explicit and environment-specific.
10. As a writable member, I want one action to scan every Knowledge Base in the current Workspace, so that I do not need to synchronize each Knowledge Base manually.
11. As a user, I want only Canvas DataSource records selected, so that unrelated connectors are never synchronized by this action.
12. As a user, I want only active Canvas DataSource records triggered, so that paused or errored sources are not implicitly resumed or retried.
13. As a user, I want DataSource records with an already-running latest Sync Log skipped, so that repeated clicks do not knowingly create duplicate work.
14. As a user, I want the synchronization action disabled while that Workspace already has a request in progress, so that accidental double submission is prevented.
15. As a user, I want to switch to another Workspace while synchronization is being started, so that a slow Workspace does not block unrelated work.
16. As a user, I want synchronization state stored separately per Workspace, so that a result from Workspace A is never presented as a result for Workspace B.
17. As a user returning to a previously selected Workspace, I want to see its latest synchronization result from the current page session, so that I can recover context after switching.
18. As a user, I want successful submissions summarized by count, so that I know how many Canvas synchronization jobs WeKnora accepted.
19. As a user, I want already-running sources summarized separately, so that skipped duplicate work is distinguishable from failure.
20. As a user, I want inactive sources summarized separately, so that the number of discovered Canvas sources can be reconciled with the number started.
21. As a user, I want DataSource trigger failures summarized, so that a partial batch is not falsely presented as fully successful.
22. As a user, I want Knowledge Base scan failures summarized, so that missing Canvas sources are not silently treated as an empty result.
23. As a user in a Workspace without Canvas DataSource records, I want a clear zero-result message, so that I know the scan completed and no work was required.
24. As a user, I want a successful summary announced as status text, so that assistive technology reports completion without treating it as an error.
25. As a user, I want any partial failure announced as an alert, so that assistive technology gives the failure appropriate priority.
26. As a security owner, I want every synchronization request authenticated and CSRF-protected, so that another origin cannot trigger content mutations.
27. As a security owner, I want the server to re-check current Workspace membership and write permission, so that hidden UI controls are never the authorization boundary.
28. As a security owner, I want the server to enumerate Knowledge Bases itself, so that a client cannot submit foreign Knowledge Base IDs for synchronization.
29. As a platform operator, I want scan and trigger calls capped at a small concurrency, so that one large Workspace does not create an unbounded burst against WeKnora.
30. As a platform operator, I want individual upstream failures isolated, so that one unavailable Knowledge Base or DataSource does not prevent independent jobs from starting.
31. As a maintainer, I want raw upstream error bodies excluded from the batch response, so that internal details and sensitive information are not exposed in the UI.
32. As a maintainer, I want the application to consume the existing DataSources SDK API, so that it does not create a second transport, authentication, or error model.
33. As a user, I want “started” to mean accepted by WeKnora rather than fully synchronized, so that the interface does not make a false completion claim.
34. As a user, I want a later click to replace the previous status for that Workspace, so that the visible result always describes the most recent batch attempt.

## Implementation Decisions

- Product terminology uses **Workspace**, **Knowledge Base**, **DataSource**, and **Sync Log**. WeKnora wire fields retain `tenant_id` and `X-Tenant-ID` where required.
- The control is a topbar dropdown labeled “同步 Canvas”, placed immediately before the account menu. It is not a split button: opening the menu never starts synchronization.
- The menu is rendered only for application write roles `owner`, `admin`, and `contributor`. `viewer` does not see it. The service repeats authorization checks; client visibility is not an authorization mechanism.
- The menu is hidden for LTI sessions (`authMethod === "lti"`): course-level Canvas synchronization is owned by Portal + provisioning-daemon there, and the Workspace scan would only report "no Canvas DataSource to sync". Non-LTI sessions (password/OAuth) keep the menu so independent users can still sync the Canvas files they can see.
- A new server-side environment variable, `WEKNORA_DATASOURCE_URL`, stores the complete WeKnora DataSource configuration page URL. It is separate from `WEKNORA_BASE_URL` and is never read directly by browser code.
- The configuration URL boundary accepts only an absolute `http:` or `https:` URL. The same-origin application exposes only the validated URL/configured state needed by the menu. Missing or invalid configuration disables “配置数据源” without disabling “立即同步”.
- Opening the configuration page uses a new browsing context with `noopener,noreferrer`. No API credential, access token, Workspace ID, or user data is appended to the URL by this feature.
- “立即同步” calls one same-origin mutation endpoint with the current `workspace_id`. The endpoint requires an authenticated principal, CSRF validation, current Workspace membership, and write access before contacting WeKnora.
- The server obtains a request-scoped WeKnora client fixed to the validated request Workspace. The client-supplied Workspace ID declares the target only; it does not prove membership or permission.
- The server lists the Workspace’s Knowledge Bases itself. It does not accept Knowledge Base IDs or DataSource IDs from the browser.
- For each Knowledge Base, the server calls the existing `dataSources.list(knowledgeBaseId)` SDK method. A record is a Canvas source only when the primary wire field satisfies `dataSource.type === "canvas"`; `config.type` is not a fallback discriminator.
- Canvas sources are eligible only when `dataSource.status === "active"`. Every other status, including `paused`, `error`, and unknown future values, increments the inactive skip count and is not triggered.
- An eligible source with `dataSource.latest_sync_log?.status === "running"` increments the running skip count and is not triggered. This is a best-effort duplicate guard, not a distributed lock; WeKnora remains authoritative under races.
- If the same DataSource ID appears more than once in scan results, it is processed once. Records whose `tenant_id` or `knowledge_base_id` contradict the request-scoped Workspace/Knowledge Base are never triggered and are treated as scan failures.
- Knowledge Base scans run through a bounded worker pool with concurrency 4. Eligible DataSource triggers run through a separate bounded worker pool with concurrency 4. No new concurrency dependency or configuration knob is introduced.
- The batch is non-transactional and uses best-effort execution. A failed scan does not stop other scans; a failed trigger does not stop other triggers. Accepted Sync Logs cannot be rolled back.
- The mutation endpoint returns after every eligible trigger attempt settles. It never calls `listSyncLogs` or `getSyncLog`, never polls a Sync Log, and never waits for terminal states.
- A successful trigger means WeKnora accepted the asynchronous request and returned a Sync Log. The UI wording is “已启动”, never “同步完成”.
- The successful batch response contains non-negative integer counters only:
  - `started`: accepted asynchronous sync jobs;
  - `alreadyRunning`: active Canvas sources skipped because the latest Sync Log is running;
  - `inactive`: Canvas sources skipped because their DataSource status is not active;
  - `triggerFailed`: eligible sources whose trigger request failed;
  - `scanFailed`: Knowledge Bases whose DataSource list could not be trusted or loaded.
- A completed scan with no Canvas sources returns HTTP success and all counters at zero. Best-effort item failures also return the summary as a completed batch response; authentication, CSRF, Workspace validation, membership, and top-level authorization failures use the existing API error contract.
- Raw upstream errors, DataSource names, Knowledge Base names, IDs, and Sync Log details are not returned in the summary. Server logging may record errors using existing structured logging rules without credentials.
- The browser keeps a per-Workspace state entry for the current page lifetime: `idle`, `starting`, or `settled` with the last summary. This state is not persisted to local storage or the database.
- A Workspace’s “立即同步” item is disabled only while that Workspace is in `starting`. Switching Workspace remains enabled. A late response updates the state entry keyed by the request’s original Workspace, not whichever Workspace is active when it resolves.
- Topbar feedback is persistent until a later attempt replaces it or the page session ends. A summary with `scanFailed > 0` or `triggerFailed > 0` uses an alert; all other summaries use polite status semantics.
- Summary copy includes every non-zero category. The all-zero case explicitly states that no Canvas DataSource requires synchronization.
- No database schema or migration is required.

## Testing Decisions

- Tests assert externally observable contracts: HTTP status and response payload, authorization effects, SDK calls, user-visible controls, click behavior, disabled state, safe link opening, and accessible status output. They do not inspect source text, private helper state, worker-pool internals, CSS implementation, or exact component decomposition.
- The primary server seam is the same-origin batch synchronization route. One route-level test suite covers:
  - authentication, CSRF, Workspace ID validation, membership, and write authorization before upstream calls;
  - server-owned Knowledge Base enumeration rather than browser-supplied resource IDs;
  - strict Canvas type filtering;
  - active-only triggering;
  - already-running and inactive skips;
  - duplicate IDs and inconsistent ownership records;
  - empty Workspace and no-Canvas outcomes;
  - partial scan and trigger failures with continued execution;
  - exact summary counters and omission of upstream error details;
  - request-scoped Workspace client use.
- Route tests follow the existing API route prior art: hoisted service fixtures, direct invocation with real `Request` objects, and assertions against returned `Response` values and service calls.
- The primary UI seam is `WorkspacePage`. Its behavior test suite covers:
  - control visibility for owner/admin/contributor and absence for viewer;
  - dropdown structure and no synchronization on menu open;
  - configured URL opening in a new safe browsing context;
  - missing URL disabling only the configuration action with an explanation;
  - batch request targeting the active Workspace;
  - per-Workspace in-flight disabling and ability to switch Workspace;
  - late-response attribution to the originating Workspace;
  - all-zero, successful, skipped, and partial-failure summaries;
  - `role="status"` versus `role="alert"` behavior.
- UI tests follow the existing WorkspacePage prior art: mocked same-origin fetch behavior, Solid Testing Library role queries, and user-level events.
- The SDK transport is not re-tested by the Web feature suite. Existing `DataSourcesApi` tests remain the authority for DataSource list/trigger URL mapping, encoding, Workspace headers, cancellation, and upstream error conversion.
- Verification for implementation must run the focused route and WorkspacePage tests, Web TypeScript checking, and the repository’s substantial-change verification command. Browser smoke testing must open the menu, exercise a mocked or safe configured environment, trigger a batch, switch Workspaces during an in-flight request, and observe correctly attributed topbar output.

## Out of Scope

- Creating, editing, deleting, pausing, resuming, or storing Canvas DataSource credentials inside this application.
- Reimplementing the WeKnora DataSource configuration UI.
- Deriving or guessing a WeKnora frontend path from `WEKNORA_BASE_URL`.
- Synchronizing non-Canvas connector types.
- Manually synchronizing paused, errored, or unknown-status Canvas DataSources.
- Waiting for Sync Logs to reach `success`, `partial`, `failed`, or `canceled`.
- Background polling, progress bars, notifications after terminal completion, retries, exponential backoff, or scheduled synchronization.
- Full synchronization mode overrides, cursor manipulation, conflict-strategy changes, or deletion-policy changes.
- A cross-Workspace “sync all” operation.
- Persisting batch history across reloads, tabs, devices, or server restarts.
- Returning item names, item IDs, or raw upstream errors to the browser.
- Adding a shared workspace package or a third-party concurrency/toast dependency.
- Changing WeKnora server RBAC or DataSource semantics.

## Further Notes

- The DataSources SDK surface needed by this feature is present and exported. On 2026-07-29, the SDK test command completed with 9 test files and 302 tests passing.
- The SDK package TypeScript check is not currently green because two DataSource test variables are unused. This is a pre-existing quality-gate defect and does not change this feature’s product contract.
- The previously approved SDK spec notes that upstream manual synchronization authorization may be stricter than the application’s general write-role model. Implementation must verify the deployed WeKnora role mapping for `contributor`; an upstream 403 is counted as `triggerFailed`, never presented as a successful start.
- `latest_sync_log.status === "running"` can become stale between list and trigger. The UI guard reduces obvious duplicates but cannot guarantee exactly-once execution; no such guarantee is claimed.
