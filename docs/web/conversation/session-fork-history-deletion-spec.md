# Session Fork 与历史会话永久删除规格

- 状态：Approved
- 更新日期：2026-07-28
- 适用范围：`apps/web`
- 关联规格：浏览器身份与用户级会话管理修复规格、Workspace 知识卡片 MVP 规格

本文使用现有领域术语：**聊天会话（Session）**、**消息（Message）**、**回合（Turn）**、**活跃回合**、**Workspace**、**主体（Principal）**、**引用（Reference）**、**检索快照（Retrieval Snapshot）**和 **Card**。

## Problem Statement

用户需要从历史对话中的具体节点探索另一条对话路径，而不是只能复制完整 Session。当前 Fork 位于 Session 菜单，并复制源 Session 的全部消息，因此无法表达“从这条 Message 开始走另一条分支”。用户也无法在选择历史用户消息时先修改原问题再发送。

用户还需要可靠地清理不再需要的历史 Session。现有永久删除能力缺少完整的风险说明，删除当前 Session 后会选择相邻 Session，而不是进入一个新建的空白 Session；活动回合冲突也没有向用户提供足够明确的处理指引。

Fork 和删除均为高影响操作。系统必须维持 Session 所有权与 Workspace membership 边界、消息顺序、引用和检索快照的一致性，并避免因删除源 Session 而连带删除用户已整理的 Card 或独立 Fork。

## Solution

用户可以从每条符合条件的 Message 操作菜单执行 Fork：

- 从已完成的 assistant Message Fork 时，新 Session 包含截至该 Message 的完整历史。
- 从 user Message Fork 时，新 Session 只包含该 Message 之前的历史，所选 Message 的正文被预填到新 Session 输入框，供用户修改后发送。
- Fork 不自动发起模型调用，成功后立即切换到新 Session。
- 新 Session 暂以 `Fork · 原标题` 命名；首次新回答成功后，现有自动标题机制生成并替换临时标题。
- 系统持久记录来源 Session 和分叉 Message，但本次不在 UI 展示分支关系。

用户可以从 Session 菜单逐条永久删除完整历史 Session。删除前必须看到明确风险说明；确认后立即硬删除，无法恢复。Card 保留，但其来源变为不可用。删除当前 Session 后，系统创建并进入一个新的空白 Session。若目标 Session 存在活跃回合，Fork 和删除均被拒绝，并提示用户先停止生成。

## User Stories

1. As a Session owner, I want to Fork from a specific historical Message, so that I can explore a different conversational path from an exact point.
2. As a Session owner, I want the Fork action next to the target Message, so that the branch point is unambiguous.
3. As a Session owner, I want to Fork from a completed assistant Message, so that I can continue from an answer I consider useful.
4. As a Session owner, I want the assistant Message included in the new Session, so that the new branch preserves the answer that motivated it.
5. As a Session owner, I want references attached to copied Messages preserved, so that historical claims remain inspectable in the Fork.
6. As a Session owner, I want retrieval snapshots attached to copied assistant Messages preserved, so that the copied history retains its audit evidence.
7. As a Session owner, I want to Fork from a user Message, so that I can revisit and revise an earlier question.
8. As a Session owner, I want a selected user Message placed in the new Session composer instead of duplicated in history, so that I can edit it before sending.
9. As a Session owner, I want history before the selected user Message preserved, so that my revised question retains the intended prior context.
10. As a Session owner, I want Fork creation not to call the model automatically, so that I control when generation and its cost begin.
11. As a Session owner, I want to enter the new Session immediately after Fork succeeds, so that I can continue the new branch without another navigation step.
12. As a Session owner, I want a temporary `Fork ·` title, so that an untouched branch is recognizable in the Session list.
13. As a Session owner, I want the first successful new answer to trigger automatic retitling, so that the branch title reflects its new direction.
14. As a Session owner, I want a manual rename to remain authoritative, so that later generation does not overwrite a title I chose.
15. As a Session owner, I want failed Fork creation to leave the source Session unchanged, so that retrying is safe.
16. As a Session owner, I want streaming or incomplete assistant output to omit the Fork action, so that I cannot branch from a partial answer.
17. As a Session owner, I want Fork rejected while any Turn in the source Session is active, so that the copied history is a stable snapshot.
18. As a Session owner, I want a busy rejection to tell me to stop generation first, so that I know how to proceed.
19. As a Session owner, I want Fork contents to be independent of the source Session, so that later messages or deletion in either Session do not mutate the other.
20. As a Session owner, I want the system to retain source Session and source Message identifiers, so that branch lineage can support future audit or navigation features.
21. As a Session owner, I want a Fork to survive deletion of its source Session, so that deleting old history does not destroy useful branches.
22. As a Session owner, I want to delete one complete historical Session at a time, so that I can clean up my history deliberately.
23. As a Session owner, I want a confirmation dialog before permanent deletion, so that a menu misclick cannot immediately destroy history.
24. As a Session owner, I want the dialog to name the Session being deleted, so that I can verify the target.
25. As a Session owner, I want the dialog to state that deletion is permanent and cannot be recovered, so that the consequence is explicit.
26. As a Card user, I want Cards derived from a deleted Session to remain available, so that deleting chat history does not erase curated knowledge.
27. As a Card user, I want a preserved Card whose source was deleted to report that its source is unavailable, so that the UI does not offer a broken or misleading navigation path.
28. As a Session owner, I want deletion rejected while the Session has an active Turn, so that generation cannot race with cascading deletion.
29. As a Session owner, I want a busy deletion rejection to keep the confirmation context and explain that I must stop generation, so that I can resolve the conflict without losing track of the target.
30. As a Session owner, I want deleting the currently open Session to create and open a new blank Session, so that I return to a stable state ready for new work.
31. As a Session owner, I want deleting a non-current Session to keep my current Session selected, so that history cleanup does not interrupt my work.
32. As a Principal, I want Fork and deletion restricted to Sessions I own while I retain Workspace membership, so that another member cannot read, copy, or destroy my private chat history.
33. As a Principal, I want unauthorized, foreign, missing, and membership-lost Sessions to share the same not-found response, so that the API does not leak Session existence or ownership.
34. As a user on a failed network request, I want Fork or deletion failure to leave local navigation and Session state consistent with the server, so that the UI does not claim an operation succeeded when it did not.
35. As a user, I want only user Messages and completed assistant Messages to expose Fork, so that system data, error placeholders, and partial output cannot become branch points.

## Implementation Decisions

1. **Message-level Fork replaces Session-level Fork.** Remove Fork from the Session list menu. Add it to eligible Message action menus. Rename and delete remain Session-level operations.

2. **Eligible branch points are explicit.** Every persisted user Message is eligible when its Session has no active Turn. An assistant Message is eligible only when it represents completed, stable output. Streaming assistant output, failed/error placeholders, system content, and any non-user/non-assistant records do not expose Fork.

3. **Fork request contract.** Continue using the same-origin mutation endpoint for a source Session, but require a JSON body containing `message_id`. The endpoint returns `201` with the newly created `SessionDetail`. The request does not accept `workspace_id`, `user_id`, a target role, a copy boundary, a title, or prefilled draft content; these are derived from persisted source data.

4. **The server derives the copy boundary.** It verifies that the target Message belongs to the owned source Session. For an assistant target, copy Messages with `sequence <= target.sequence`. For a user target, copy Messages with `sequence < target.sequence`. This role-dependent rule is authoritative and cannot be overridden by the client.

5. **User-target draft is client state, not persisted history.** After a successful user-target Fork, the controller maps the selected source Message text into the new Session draft. It does not create a Message or Turn until the user submits the composer. The client already has the selected Message used to invoke the action; the API response remains a Session resource rather than mixing ephemeral composer state into the server contract.

6. **Copying is atomic.** New Session creation, lineage insertion, ordered Message copies, Reference copies embedded in Messages, and Retrieval Snapshot copies occur in one database transaction. Any validation or insertion failure rolls back the entire Fork.

7. **Copied Messages receive new identities.** Preserve their relative order, role, parts, references, citation integrity fields, and copied retrieval evidence. Generate new Message IDs and clear Turn associations. Do not copy Turns or idempotency keys. The Fork is independent history, not a second view over shared Message rows.

8. **Lineage is persisted on the Fork Session.** Add nullable source Session ID and source Message ID fields to Session persistence. New Forks set both fields. Ordinary and legacy Sessions keep both null. Store lineage as non-cascading identifiers rather than a deleting foreign key so that permanent deletion of a source does not delete, block, or rewrite descendants.

9. **Lineage is not exposed in this UI iteration.** Persistence supports future provenance display and navigation, but no “Forked from” label or backlink is added. If lineage is exposed later, a deleted or inaccessible source must resolve to a single unavailable state without leaking existence.

10. **Ownership and membership remain authoritative.** The endpoint derives the Principal from the application Session, scopes the source by owner, derives Workspace from persisted source data, and confirms current Workspace membership before reading the target or creating the Fork. Foreign, missing, cross-Workspace, and membership-lost resources return the same `404 SESSION_NOT_FOUND` behavior.

11. **Active Turn handling remains server-enforced.** A source Session with a `pending` or `streaming` Turn returns `409 SESSION_BUSY` for Fork or delete. The UI may hide or disable operations based on known state, but it must still handle a server conflict. The displayed message instructs the user to stop generation before retrying; neither operation implicitly cancels generation.

12. **Temporary Fork title and auto-title state.** Fork creation sets the title to `Fork · ${sourceTitle}`, truncated by the existing 80-code-point title rule, and marks automatic title generation pending. The first successful new assistant answer uses the existing title-generation flow and replaces the temporary title. A manual rename clears the pending flag and prevents later automatic replacement. A title-generation failure leaves the temporary title and pending state available for the next successful answer.

13. **Fork navigation is success-dependent.** Only after the server returns the new Session does the controller append it to the active Workspace, select it, clear active citation state, hydrate copied citations, set the user-target draft when applicable, and focus the composer. Failure leaves the source selection and history unchanged.

14. **Deletion remains hard deletion.** Deleting a Session immediately removes the Session and cascades through its Messages, Turns, Retrieval Snapshots, and bootstrap association. There is no soft-delete column, retention period, restore API, or recycle bin.

15. **Cards remain independent.** Session deletion does not delete Cards. Card source identifiers are intentionally not cascading foreign keys. Existing source lookup semantics continue returning source unavailable when the source Session or Message no longer exists or cannot be accessed.

16. **Permanent-delete confirmation is specific.** The dialog displays the target Session title and states: the Session and its conversation history will be permanently deleted; the operation cannot be undone; Cards remain, but their conversation source becomes unavailable. The destructive confirmation button is labeled as permanent deletion rather than a generic confirmation.

17. **Current-Session deletion creates a new blank Session.** After a successful deletion of the active Session, the client creates a new `blank` workflow Session and selects it, even when other historical Sessions remain. It does not select an adjacent Session and does not reuse a prior bootstrap Session. If blank Session creation fails, the deleted Session remains absent, active selection becomes empty, and the existing Session error surface reports creation failure without fabricating local data.

18. **Non-current deletion preserves navigation.** After a successful deletion of another Session, remove only that summary from local state and retain the current Session, draft, citation selection, and active stream state.

19. **Mutation results preserve error meaning.** The client/controller boundary must distinguish success, not found, busy, and generic failure instead of collapsing all failures to `false`. This enables the required “stop generation first” instruction while retaining existing not-found concealment and generic error handling.

20. **Session list pagination is unchanged.** The feature operates on Sessions currently presented by the existing list. Loading beyond the current first page is a separate concern and is not coupled to Fork or deletion behavior.

21. **Prior-spec override.** This specification supersedes only the earlier decision that deleting the active Session selects an adjacent Session or bootstraps an existing default. All unchanged identity, ownership, CSRF, membership, error-envelope, ordering, pagination, and active-Turn requirements remain in force.

## Testing Decisions

1. Tests must assert externally observable contracts: returned status and resource shape, persisted Session/Message/evidence state, visible controls and warnings, composer contents, selected Session, and navigation after success or failure. They must not assert private helper calls, SQL text, DOM class names, or incidental component structure.

2. Two existing high-level seams are required because no single seam can prove both transactional persistence and browser-facing interaction without duplicating production boundaries:
   - The existing database-backed Session service suite is the server seam for atomic Fork, exact sequence boundary, fresh Message IDs, copied references and retrieval snapshots, omitted Turns, lineage persistence, active-Turn rejection, hard-delete cascade, surviving Forks, and surviving Cards with unavailable sources.
   - The existing Workspace page/component integration suite is the user seam for Message menu eligibility, user-message draft prefill, no automatic send, successful navigation, temporary title updates from the existing SSE title event, destructive dialog copy, busy feedback, current-Session blank creation, and non-current selection preservation.

3. Existing route-handler access tests remain the narrow security seam. Extend them to prove CSRF enforcement, Principal ownership, membership authorization before mutation, required and valid `message_id`, target ownership concealment, `201` Fork success, `204` delete success, and stable `404`/`409` error envelopes. Do not add a second authorization abstraction for testing.

4. Server Fork tests must cover both branch rules independently:
   - assistant target copies the target and excludes every later Message;
   - user target excludes the target and every later Message.

5. Server Fork tests must use a history containing multiple Turns, Message references, citation diagnostics, and at least one Retrieval Snapshot. Assertions must prove exact copied content and evidence, new Message IDs, preserved order, null Turn links, and absence of out-of-bound data.

6. A rollback test must force failure after new Session insertion and prove that no partial Session, lineage, Message, or snapshot remains.

7. Lineage tests must prove ordinary Sessions have null lineage, Forks store the exact source Session and selected Message IDs, nested Forks point to their immediate source and selected Message, and deleting a source leaves descendants readable with retained non-navigable lineage identifiers.

8. Auto-title tests should extend the existing title-generation seam. They must prove Forks begin pending with `Fork ·` titles, the first successful answer replaces the title, manual rename disables replacement, and generation failure preserves the temporary title and pending behavior.

9. UI interaction tests must invoke Fork through the rendered Message menu. They must prove completed user and assistant Messages expose the action, streaming assistant output does not, assistant-target Fork opens copied history, and user-target Fork opens prior history with the exact selected text in the composer without calling send.

10. Deletion UI tests must assert the target title and all risk statements are visible before mutation. Cancel must issue no delete request. Confirm must issue exactly one request and prevent duplicate submission while pending.

11. Deletion state tests must prove deleting the active Session creates and selects a new blank Session rather than selecting a neighbor, while deleting a non-current Session retains the current Session unchanged.

12. Busy-path tests must use the stable `SESSION_BUSY` response, prove no Fork/delete local mutation occurs, and assert the visible instruction to stop generation. Generic network failures must retain the source or target state and show the generic failure surface.

13. Card prior art is the existing source-unavailable database-backed test. Extend or retain it to prove the Card content remains listed after Session deletion while source resolution becomes unavailable.

14. Verification for implementation must run the narrow server, route, controller, and component suites covering these contracts, followed by TypeScript checking and the repository’s substantial-change verification command.

## Out of Scope

- Forking an entire Session from the Session list menu.
- Automatically calling the model when a Fork is created.
- Copying or resuming active, streaming, failed, cancelled, or partial assistant output.
- Editing an already persisted historical Message in place.
- Copying Turns, idempotency keys, or generation execution state.
- Displaying lineage, branch trees, “Forked from” labels, source backlinks, or branch comparison UI.
- Deleting a single Message, a single Turn, or all Messages after a selected point.
- Deleting several Sessions at once or deleting all history.
- Soft deletion, recycle bin, retention windows, undo, or restore.
- Cascading Session deletion into Cards.
- Blocking source deletion because Fork descendants or Cards exist.
- Automatically stopping or cancelling an active Turn as a side effect of Fork or deletion.
- Changing Session-list pagination or loading more than the currently supported page.
- Changing Card source authorization or exposing whether an inaccessible source still exists.

## Further Notes

- The current codebase already provides whole-Session transactional Fork, hard deletion, active-Turn rejection, ownership/membership authorization, copied references and retrieval snapshots, title generation, and Card source-unavailable semantics. This work narrows Fork to a selected Message, moves its UI entry point, adds lineage, changes active-delete navigation, and completes the destructive interaction contract rather than introducing an unrelated Session subsystem.
- “Selected user Message is included” is intentionally refined into an editable branch-point rule: it is represented in the new composer, not duplicated in persisted history. Sending the unmodified draft creates exactly one new user Message and one new Turn through the normal chat path.
- Lineage identifiers are historical metadata, not authorization handles. Any future lineage lookup must repeat owner and Workspace membership checks and collapse deleted, foreign, and inaccessible sources into one unavailable result.
- Because deletion is permanent, local state must not remove a Session before the server confirms success. Conversely, after a confirmed `204`, failure to create the replacement blank Session must not resurrect the deleted Session in the UI.
