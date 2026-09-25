# 统一文件上传、处理状态与检索选择生命周期

## Problem Statement

用户在知识库中上传文件后，无法从文件列表稳定、及时地理解文件当前处于上传、解析还是可检索状态。

当前实现将一次页面生命周期内的新上传表示为临时上传项，将 WeKnora 中已经存在的 Knowledge 表示为正式文件项。这两套状态模型造成以下问题：

- 新文件完成解析并重新加载整个目录前，不会成为正式文件项，检索勾选出现过晚且文件行会发生替换。
- 已经存在于目录中的 `pending`、`processing` 或 `finalizing` 文件只在目录载入时额外查询一次状态，不会持续同步；刷新页面或重新进入 Workspace 后，文件状态可能长期陈旧。
- 临时上传项使用固定 2 秒轮询并在 10 分钟后永久暂停；一次状态查询失败也会永久暂停，无法从瞬时网络故障中恢复。
- 非 ready 文件可以显示可操作的检索勾选，但发送消息时仅 `completed + enabled` 文件实际参与检索，界面表达与真实行为不一致。
- 临时上传项的“移除”只中止客户端请求并隐藏行；若 WeKnora 已经创建 Knowledge，则可能遗留继续处理但用户看不到的服务端文件。
- 多文件上传使用无界并发，状态查询也没有统一的 Workspace 级调度原则。
- 文件检索选择只存在页面内存，刷新后所有文件重新默认选中，用户的显式选择丢失。

用户需要一条从选择本地文件到文件可检索、失败、重试或删除的连续文件生命周期；状态必须自动恢复同步，检索选择必须只在真实可检索时可操作，并且界面行为必须与聊天实际采用的 Knowledge 范围一致。

本规格修订并取代既有[上传规格](./knowledge-file-upload-spec.md)中与临时上传行、固定 2 秒轮询、10 分钟硬停止及手动重新检查有关的条款，也修订并取代既有[检索选择规格](../retrieval/file-pane-retrieval-selection-spec.md)中“非 ready 文件可操作”和“选择不写入 localStorage”的条款。Workspace 隔离、Knowledge ID 白名单和服务端重新授权要求继续有效。

## Solution

文件面板使用一套统一文件行表示本地上传任务和 WeKnora Knowledge。用户选择文件后，该行立即出现并按同一身份原位经历“等待上传、上传中、排队、解析、索引、收尾、可检索或失败”；完成时不再替换为另一种行，也不因状态变化重新排序。

批量上传通过 Workspace 级有界队列执行，最多同时上传 3 个文件。上传成功后，同一行绑定服务端 Knowledge ID，并加入 Workspace 级状态同步调度。当前活动 Workspace 中所有非终态正式文件都参与自动状态同步，因此刷新页面或重新进入 Workspace 后也能恢复。状态查询逐文件调用现有状态接口，最多同时发出 5 个请求；轮询前快后慢、页面后台暂停、网络错误自动退避且没有硬超时。

检索勾选严格表达文件能力：新文件上传中和处理中显示禁用且预选；只有 `completed + enabled` 时可操作并实际参与检索。解析失败或 `completed + disabled` 时禁用并取消选择。解析失败可原位重新解析；重新解析后恢复禁用预选。用户对 ready 文件的选择按用户和 Workspace 保存在浏览器本地。

处理中和完成后的文件都可以真正删除。删除调用现有 WeKnora Knowledge 删除能力；处理中删除会停止处理并清理文件及派生数据。上传取消与服务端创建成功发生竞态时，客户端在获得 Knowledge ID 后补发删除，避免孤儿 Knowledge。

## User Stories

1. As a Workspace contributor, I want a selected local file to appear immediately in its target knowledge base, so that I know the upload action was accepted.
2. As a Workspace contributor, I want one stable file row from selection through completion, so that the file does not disappear, duplicate, or jump when its backend identity becomes available.
3. As a Workspace contributor, I want queued files to show “等待上传”, so that I can distinguish queueing from a stalled network request.
4. As a Workspace contributor, I want at most three files to upload concurrently, so that a large selection does not overwhelm my browser or the application.
5. As a Workspace contributor, I want one failed upload not to block other queued uploads, so that a batch can make partial progress.
6. As a Workspace contributor, I want newly selected files to stay at the top in selection order, so that I can track the batch without rows moving as states change.
7. As a Workspace contributor, I want the current page to reject selecting the same File twice, so that accidental duplicate selection does not create duplicate tasks.
8. As a Workspace contributor, I want files with the same name but different identity to remain uploadable, so that legitimate revisions are not rejected by a filename-only rule.
9. As a user, I want upload progress to use truthful stages rather than an invented percentage, so that the interface does not imply precision unavailable from the SDK.
10. As a user, I want stable product stages such as queueing, parsing, indexing, and finalizing, so that upstream implementation terms do not leak into the interface.
11. As a user, I want unknown upstream stages to fall back to “处理中”, so that a WeKnora version change does not expose broken labels.
12. As a user, I want all non-terminal files in the active Workspace to keep synchronizing, so that files created before this page lifecycle remain current.
13. As a user, I want status synchronization to resume after refreshing or revisiting a Workspace, so that processing state is not tied to an in-memory upload task.
14. As a user, I want recently started or changed files checked every two seconds, so that short processing jobs update promptly.
15. As a system operator, I want unchanged polling to slow to five seconds after 30 seconds and ten seconds after two minutes, so that long processing jobs do not cause needless request volume.
16. As a user, I want polling to continue without a hard timeout while the file remains non-terminal, so that legitimate long-running parsing does not become permanently stale.
17. As a user, I want background tabs to stop polling and synchronize immediately when visible again, so that resources are saved without leaving the returning view stale.
18. As a system operator, I want no more than five file-status requests in flight, so that large batches do not create unbounded request bursts.
19. As a system operator, I want a polling round to finish before another begins, so that slow requests do not overlap subsequent rounds.
20. As a user, I want a temporary status-query failure to preserve the last confirmed processing state, so that network failure is not misreported as parsing failure.
21. As a user, I want failed status synchronization to recover automatically, so that I do not have to operate a manual retry control.
22. As a user, I want synchronization failures to retry with 2, 5, 10, then 30 second backoff, so that recovery is prompt without continuously pressuring a failing service.
23. As a user, I want each stale file row to show “状态暂无法同步”, so that I know exactly which displayed states may be outdated.
24. As a user, I want the file panel to summarize the number of synchronization failures, so that problems remain visible even in a long or collapsed list.
25. As a user, I want a status-query 404 to remove the missing file and notify me, so that the application does not retry a Knowledge that no longer exists.
26. As a user, I want terminal status changes and mutations to trigger one catalog reconciliation, so that the local list eventually matches WeKnora without polling the full catalog continuously.
27. As a user, I want a new upload to be preselected for future retrieval, so that successful upload naturally leads to using the file.
28. As a user, I want uploading and processing files to show a checked but disabled retrieval control, so that future intent is visible without implying current retrievability.
29. As a user, I want only `completed + enabled` files to expose an operable retrieval checkbox, so that every available control corresponds to a real capability.
30. As a user, I want a parse failure to disable and clear the retrieval selection, so that a failed file is not presented as part of my effective retrieval scope.
31. As a user, I want `completed + disabled` to disable and clear the retrieval selection, so that an unenabled Knowledge is not presented as retrievable.
32. As a user, I want the same ready predicate to drive the checkbox, select-all state, and message submission, so that the interface and retrieval request cannot disagree.
33. As a user, I want select-all to affect only `completed + enabled` files, so that disabled controls do not create an unexplained indeterminate selection.
34. As a user, I want a parse failure to retain the file row and authoritative error reason, so that I can understand and recover from the problem.
35. As a user, I want one “重试” action for upload and parse failure, so that recovery has one predictable entry point.
36. As a user, I want upload retry to resend the original in-memory File, so that I do not have to select it again during the same page lifecycle.
37. As a user, I want parse retry to reparse the existing Knowledge rather than create a duplicate, so that file identity and ordering remain stable.
38. As a user, I want parse retry to restore disabled preselection, so that successful recovery automatically makes the file part of future retrieval.
39. As a user, I accept that a pre-upload failure disappears after refreshing, so that the application need not persist local file content in browser storage.
40. As a user, I want processing files to be deletable, so that an accidental upload can be stopped without waiting for parsing to finish.
41. As a user, I want processing-file deletion to warn that processing will stop and the file will be deleted, so that the impact is explicit.
42. As a user, I want ready-file deletion to warn that the file and index will be removed from future retrieval, so that the impact is explicit.
43. As a user, I want a deleting row to disable all competing operations, so that I cannot retry, select, preview, or delete it twice during deletion.
44. As a user, I want a deleted file removed only after the server confirms deletion, so that a failed delete does not falsely hide existing data.
45. As a system operator, I want cancelling an upload to clean up a Knowledge created by a late successful response, so that client/server races cannot leave orphaned files.
46. As a user, I want my ready-file retrieval choices restored after refreshing the page, so that explicit exclusions are not silently lost.
47. As a user sharing a browser with another account, I want retrieval choices scoped by user and Workspace, so that preferences do not leak between accounts or tenants.
48. As a user, I want newly discovered files to default selected while existing choices are restored, so that persisted preferences do not suppress new content silently.
49. As a user, I want deleted or no-longer-visible file IDs removed from local preferences, so that browser storage does not accumulate stale selection records.
50. As a user, I want switching Workspace to stop old uploads and status writes from modifying the new Workspace, so that tenant state remains isolated.
51. As a user, I want returning to a Workspace with non-terminal files to synchronize immediately, so that the first visible state is promptly corrected.
52. As a Workspace viewer, I want to observe status and selection capability without receiving write controls, so that frontend permissions match server authorization.
53. As a security reviewer, I want every upload, reparse, status, and delete request authorized against the request Workspace and Knowledge Base, so that client IDs cannot cross Workspace isolation.
54. As a security reviewer, I want missing and cross-Workspace Knowledge to have the same not-found semantics, so that the interface does not leak resource existence.
55. As a maintainer, I want upload, polling, retry, deletion, and retrieval selection behavior concentrated behind the Workspace controller interface, so that callers do not implement competing state machines.
56. As a maintainer, I want the existing status endpoint reused for per-file synchronization, so that the feature does not add a second batch-status protocol.
57. As a maintainer, I want the existing catalog to remain authoritative for reconciliation but not serve as the high-frequency polling mechanism, so that correctness does not require expensive repeated catalog traversal.
58. As a maintainer, I want reparse exposed through the existing Workspace-scoped server module and same-origin route, so that browser code never accesses WeKnora credentials.
59. As an accessibility user, I want state changes and errors exposed through status or polite live semantics, so that I can follow asynchronous progress without relying on color.
60. As a keyboard user, I want upload, retry, retrieval selection, and delete confirmation to be fully operable by keyboard, so that file lifecycle management does not require a pointer.

## Implementation Decisions

- The product vocabulary remains **Workspace → Knowledge Base → Knowledge**. The UI may say “文件”; server and SDK integration use Knowledge. Product code uses Workspace; WeKnora wire fields continue to use Tenant terminology.
- The Workspace controller remains the deep module whose interface owns file lifecycle behavior. It hides upload scheduling, polling cadence, cancellation races, reconciliation, selection persistence, and stale-response rejection from the file panel.
- The file panel renders one file-row model for local tasks and persisted Knowledge. A row has a stable client identity immediately; after upload succeeds it binds the returned Knowledge ID without replacing the row.
- File rows have explicit lifecycle states sufficient to distinguish waiting upload, uploading, non-terminal parsing, ready, upload failure, parse failure, synchronization warning, deleting, and deleted/missing outcomes. Synchronization health is orthogonal to `parseStatus`; a transport failure never mutates an upstream parse state to `failed`.
- Newly selected rows are inserted at the top in selection order. State responses and catalog reconciliation preserve the order during the current controller lifetime. A new controller load may sort persisted files by server creation time.
- The upload scheduler has an independent concurrency limit of 3. Completion, failure, cancellation, or deletion of one upload frees one slot and starts the next queued task. One task failure does not cancel siblings.
- Current-page duplicate detection uses the tuple `name + size + lastModified`. It applies to selected or queued local Files only. Existing server Knowledge and filename-only matches do not block upload.
- Upload uses existing multipart same-origin behavior and does not expose byte-level percentages. The original `File` remains in memory only while needed for initial upload or same-page retry.
- Local upload failure rows are not persisted and disappear when the controller is recreated. The feature does not store file bytes or handles in IndexedDB.
- The status scheduler is Workspace-scoped and independent of the upload scheduler. It discovers every persisted file in the active Workspace whose parse state is non-terminal, including files loaded from catalog after refresh.
- Status synchronization uses the existing per-file status endpoint. At most 5 status requests run concurrently. A scheduling round waits for all tasks in that round to settle before computing the next delay; rounds never overlap.
- Poll cadence starts at 2 seconds after upload acceptance, reparse, any observed status change, Workspace activation, or document visibility restoration. After 30 seconds without a status change it becomes 5 seconds; after 2 minutes without a change it becomes 10 seconds.
- There is no processing-duration hard timeout. Polling continues while the controller is active, the document is visible, and at least one persisted file is non-terminal.
- When the document is hidden, status timers and in-flight scheduling are paused or their results safely ignored. When visible again, the controller immediately begins a round and resets the unchanged cadence to 2 seconds.
- A transient status failure preserves the last confirmed file fields and records synchronization health separately. Consecutive failed attempts use 2, 5, 10, then 30 second retry delays, capped at 30 seconds. A successful response clears the warning and restores normal fast cadence.
- The file panel displays per-row synchronization warnings and an aggregate count. There is no manual synchronization retry action.
- A definite status 404 means the Knowledge is unavailable. The controller stops querying it, removes its row, emits a user-facing notification, and performs one catalog reconciliation.
- Catalog is the reconciliation authority but not the polling transport. Catalog loads occur on Workspace load and after upload binding where needed, terminal transitions, successful reparse/delete mutations, and definite missing-resource outcomes. Concurrent reconciliation requests for one Workspace should be coalesced.
- New rows start with future retrieval intent selected. During waiting upload, uploading, pending, processing, and finalizing, the checkbox is checked and disabled.
- Only `parseStatus === "completed" && enableStatus === "enabled"` makes a file retrieval-operable and eligible for message submission. This single predicate drives row interactivity, select-all calculation, and effective `knowledge_ids` snapshots.
- Parse failure, cancellation, and `completed + disabled` produce a disabled and unselected retrieval state. These states never enter `knowledge_ids`.
- Parse retry uses WeKnora `reparse` on the existing Knowledge ID and returns the same row to non-terminal, disabled, preselected state. The SDK interface already exists; the application adds a Workspace-scoped service method and same-origin route with the same membership and resource-ownership checks used by status and delete.
- Upload and parse failures expose the same user-facing “重试” action. The controller dispatches to resend the in-memory File for upload failure or call reparse for persisted parse failure.
- Processing and completed Knowledge use the existing real delete operation. Delete confirmation varies by state: non-terminal deletion states that processing will stop; completed deletion states that the file and its index will be removed from retrieval.
- While deletion is pending, the row enters deleting state and disables all other operations. On successful server deletion the row and persisted selection are removed. On failure the row is restored with an actionable error.
- Cancelling or deleting a local row before its upload POST resolves aborts the request where possible. If a late successful response still returns a Knowledge ID, the controller immediately issues authenticated deletion for that Knowledge and never inserts it into the visible catalog.
- Retrieval choice persistence uses browser local storage scoped by application user ID and Workspace ID, keyed by stable Knowledge ID. It persists choices only for server-backed files; it does not persist temporary local tasks.
- Catalog merge restores stored choices for known ready Knowledge, defaults newly discovered files to selected, and prunes IDs absent from the current authoritative catalog. Deleting a file removes its stored choice.
- Select-all reads and writes only files satisfying the ready predicate. Disabled/non-terminal/failed rows do not contribute to checked or indeterminate calculation.
- Message submission continues to freeze an ordered, deduplicated `knowledge_ids` snapshot using only selected ready files. Preview state remains independent from retrieval selection.
- Stable product stage labels map known upstream stages into waiting, parsing, indexing, or finalizing. Unknown or absent stages display a generic processing state. The interface does not fabricate progress percentages.
- Workspace generation/cancellation rules continue to reject stale responses. Switching Workspace stops scheduling for the old Workspace, and no late response may write into the active Workspace.
- Every server operation revalidates membership and KB/Knowledge ownership using the request Workspace. Browser visibility or row presence is never treated as authorization.
- No database schema change is required. WeKnora remains authoritative for Knowledge lifecycle; local storage contains only user-interface retrieval preferences.

## Testing Decisions

- Tests assert external behavior through module interfaces, rendered accessibility semantics, and same-origin route responses. They do not assert private timer maps, queue arrays, implementation-specific helper calls, source text, or CSS class names.
- The primary seam is the existing Workspace controller public interface with a fake Workspace client and fake time. One controller scenario can exercise file selection, stable row identity, upload queue ordering, status transitions, adaptive timing, network backoff, visibility/Workspace changes, retry, deletion, catalog reconciliation, and retrieval snapshots.
- Controller tests follow the existing prior art for knowledge-base uploads and status polling: inject client operations, advance deterministic fake timers, and inspect public Workspace state or public controller results.
- The controller suite covers the 3-upload limit by holding requests unresolved and proving that a fourth begins only after a slot settles.
- The controller suite covers the 5-status limit and non-overlapping rounds by holding status requests unresolved and observing public client calls over fake time.
- Adaptive cadence tests cover 2-second initial polling, 5 seconds after 30 seconds unchanged, 10 seconds after 2 minutes unchanged, and reset to 2 seconds after a status change or visibility restoration.
- Error recovery tests prove that parse state is retained, synchronization warning becomes observable, retries follow 2/5/10/30-second backoff, and success clears the warning without user action.
- Long-running tests prove that polling continues beyond the former 10-minute boundary and stops only for terminal state, Workspace change, disposal, hidden-document pause, deletion, or missing resource.
- Race tests prove that deleting/cancelling before upload resolution cannot leave a visible row and causes a late-created Knowledge to be deleted.
- Selection tests prove disabled checked preselection for non-terminal files, disabled unchecked state for failure and completed-disabled files, ready-only select-all semantics, retry preselection, and exact parity with the message `knowledge_ids` snapshot.
- Local-storage tests use the controller interface with a storage adapter or isolated browser storage. They prove user + Workspace isolation, refresh restoration, default selection for new files, and pruning after authoritative catalog deletion. Storage format itself is not asserted beyond observable compatibility.
- The second seam is the new reparse same-origin route and Workspace-scoped server module interface. Route tests follow existing status and delete route prior art: validate routed Workspace/KB/Knowledge identifiers, authorization, ownership mismatch as not found, upstream error mapping, and returned non-terminal status.
- SDK reparse behavior itself is not re-tested by the application because the SDK already verifies the POST method, encoded Knowledge path, returned pending state, and upstream conflict handling.
- File-panel tests use accessible roles and names to verify checked/disabled semantics, stable stage/error text, aggregate synchronization warning, retry action, and state-specific delete confirmation. They do not reproduce controller scheduling logic.
- A focused browser smoke test covers selecting four files, seeing three upload concurrently and one queued, observing one row become processing then ready without replacement, seeing the checkbox unlock, refreshing, and observing selection restoration/status synchronization.
- Existing server retrieval tests remain the proof that only selected `completed + enabled` Knowledge IDs reach WeKnora and that invalid or cross-Workspace IDs are rejected.
- Required implementation verification includes the narrow controller, route, and file-panel tests; TypeScript checking; then the repository’s full verification command because this is a substantial TypeScript behavioral change.

## Out of Scope

- SSE, WebSocket, or any other server-push status channel.
- A new Workspace-level batch status endpoint; polling intentionally reuses per-file status.
- Byte-level upload progress or estimated parsing percentages.
- Persisting local File content or upload failure tasks across refresh, including IndexedDB or File System Access handles.
- Persisting retrieval selection to the application database, Session, message history, WeKnora, or other devices.
- Per-Session retrieval selection; selection remains scoped to user + Workspace in one browser.
- Automatically enabling `completed + disabled` Knowledge or adding an enable/disable management interface.
- Exposing cancel-parse while retaining the file. Processing users can delete the Knowledge; failed parsing users can reparse it.
- Replacing an existing same-name Knowledge or implementing upload versioning.
- Changing WeKnora server protocols, worker semantics, parse stages, or queue configuration.
- Changing KB-based grouping, file preview behavior, citation behavior, or the server-side Knowledge ID authorization model.
- Changing Workspace roles or weakening membership and resource-ownership checks.
- Persisting file row order across controller recreation.

## Further Notes

- WeKnora SDK already supports `reparse(id)`, `cancelParse(id)`, and `delete(id)`. This specification requires application exposure only for reparse and continues using the existing application delete path. Cancel-parse remains unused.
- Upstream deletion of a pending or processing Knowledge has real cleanup semantics: it marks deletion, allows workers to stop at checkpoints, attempts queue removal, and cleans derived data and the physical file. The UI must therefore say “删除”, not “隐藏”.
- The existing catalog summary already contains parse status, enable status, error, and timestamps. Per-file status adds detailed processing stage/attempt/trace. The selected polling design accepts linear request count but caps concurrency at five.
- Existing full-catalog loading performs one knowledge-base list followed by paginated knowledge lists per KB. Avoiding high-frequency catalog polling prevents that upstream request amplification.
- `completed + enabled` remains the sole definition of retrievable Knowledge across client controls, submission snapshots, and server authorization.
- This specification supersedes conflicting sections of the existing upload and retrieval-selection specifications; non-conflicting security, accessibility, retrieval, and Workspace isolation requirements remain normative.
