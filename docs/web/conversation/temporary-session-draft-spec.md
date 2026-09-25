# 临时新对话与删除竞态修复规格

- 状态：Approved
- 更新日期：2026-07-30
- 适用范围：`apps/web`
- 关联规格：Session Fork 与历史会话永久删除规格

本文沿用现有领域术语：**聊天会话（Session）**、**消息（Message）**、**回合（Turn）**、**Workspace**、**草稿（Draft）**、**当前 Session**和**Session 列表**。

## Problem Statement

用户删除当前 Session 后，系统会立即持久化并激活一个新的空白 Session。删除请求与创建替代 Session 的请求彼此分离，而且删除开始时捕获的“当前 Session”状态在异步操作完成后仍被无条件采用。当用户在请求期间切换 Session、连续删除 Session，或空 Workspace 初始化与删除流程交错时，系统可能创建多个无内容的“新对话”，并可能用迟到的异步结果覆盖用户较新的导航选择。

主动点击“新建会话”和首次打开空 Workspace 同样会立即持久化空白 Session。因此，仅打开、切换或删除对话就可能在服务端留下无实际消息的记录。用户需要一个稳定、唯一且不立即持久化的“新对话”状态：它应允许输入草稿、允许在现有 Session 之间切换，并只在用户首次发送消息时创建真实 Session。

## Solution

系统引入每个当前 Workspace 至多一个、仅存在于当前页面生命周期内的临时“新对话”状态：

- 主动点击“新建会话”、加载没有任何 Session 的 Workspace，以及成功删除当前 Session 后，都进入同一个临时状态。
- 临时状态不写入服务端，也不显示为 Session 列表项。
- 用户可在临时状态中输入内容；切换到真实 Session 后草稿保留，再次点击“新建会话”可恢复同一份草稿。
- 临时草稿不会跨页面刷新保留；切换 Workspace 时丢弃。
- 用户首次发送时，客户端先创建真实 Session，取得服务端 ID 并激活它，再通过现有发送流程提交消息。
- 创建失败时保留临时草稿并允许重试。
- 成功删除当前真实 Session 时，若用户在删除期间没有进行更新的导航，则清空既有临时草稿并进入一个空临时状态；若用户已切换到其他真实 Session，则尊重最新选择。
- 删除进行中时，待删 Session 不可被选择。删除失败不改变当前导航或临时草稿。

## User Stories

1. As a Session owner, I want deleting my current Session not to create a persisted empty Session, so that history does not accumulate meaningless records.
2. As a Session owner, I want successful deletion of my current Session to leave me ready to start a new conversation, so that the workflow remains continuous.
3. As a Session owner, I want the post-delete “new conversation” to be temporary, so that no server record exists before I actually send a message.
4. As a Session owner, I want post-delete behavior to be the same whether or not other historical Sessions remain, so that deletion has one predictable destination.
5. As a Session owner, I want deleting a non-current Session to preserve my current Session, so that cleanup does not interrupt ongoing work.
6. As a Session owner, I want a navigation choice made while deletion is pending to win over the older deletion intent, so that a late response cannot pull me away from my selected Session.
7. As a Session owner, I want a Session being deleted to be unavailable for selection while the request is pending, so that I cannot navigate into a resource that is about to disappear.
8. As a Session owner, I want deletion failure to preserve my current Session, so that the UI remains consistent with the server.
9. As a Session owner, I want deletion failure to preserve any temporary draft, so that an unrelated failed mutation cannot erase my input.
10. As a Session owner, I want successful current-Session deletion to clear an older temporary draft before presenting a fresh temporary conversation, so that text from an earlier abandoned draft is not mistaken for a post-delete continuation.
11. As a Session owner, I want repeated deletion operations not to create multiple blank Sessions, so that concurrent operations remain bounded and deterministic.
12. As a Session owner, I want an empty Workspace to open directly in a usable composer, so that I can begin typing immediately.
13. As a Session owner, I want opening an empty Workspace not to persist a Session, so that browsing alone does not mutate my history.
14. As a Session owner, I want the empty-Workspace state and the post-delete state to use the same temporary conversation model, so that “new conversation” has one lifecycle.
15. As a Session owner, I want clicking “new conversation” not to persist a Session immediately, so that an exploratory click does not create history.
16. As a Session owner, I want clicking “new conversation” repeatedly to return to the same temporary draft, so that the UI never creates duplicate local drafts.
17. As a Session owner, I want repeated clicks on “new conversation” not to clear what I have typed, so that accidental clicks do not lose work.
18. As a Session owner, I want the temporary conversation omitted from the Session list, so that the list contains only persisted history.
19. As a Session owner, I want to return to a hidden temporary draft through the “new conversation” action, so that I can continue composing after reviewing history.
20. As a Session owner, I want switching between real Sessions to leave the temporary draft intact, so that reading history does not erase unfinished input.
21. As a Session owner, I want at most one temporary draft in the current Workspace, so that its identity and recovery behavior are unambiguous.
22. As a Session owner, I want switching to another Workspace to discard the temporary draft, so that private input cannot appear under the wrong Workspace context.
23. As a Session owner, I want returning to a previously visited Workspace to start without the discarded draft, so that Workspace switching has a clean boundary.
24. As a Session owner, I want refreshing or reopening the page to discard the temporary draft, so that ephemeral input is not silently persisted in browser storage.
25. As a Session owner, I want the first send from a temporary conversation to create exactly one real Session, so that the message has a stable server-owned parent.
26. As a Session owner, I want the newly created Session to replace the temporary state before message submission, so that the existing Message and Turn pipeline can be reused without a parallel protocol.
27. As a Session owner, I want the first message to use the same send behavior as messages in existing Sessions, so that streaming, citations, errors, and title generation remain consistent.
28. As a Session owner, I want Session creation failure to leave my input visible, so that I can retry without reconstructing it.
29. As a Session owner, I want retry after creation failure to create no more than one Session, so that transient errors do not multiply history entries.
30. As a Session owner, I want duplicate send gestures while creation is pending to be suppressed, so that one draft cannot create multiple Sessions or Turns.
31. As a Session owner, I want a successful Session creation followed by a failed message submission to leave the real Session selected, so that I can retry sending through the normal flow.
32. As a Session owner, I accept that a successfully created Session may remain empty if the subsequent message submission fails, so that Session creation and the existing streaming send protocol do not require a new atomic API.
33. As a Session owner, I want a temporary conversation to have clear active styling in the main panel even though it has no Session-list row, so that I understand where my input belongs.
34. As a Session owner, I want real Session summaries to enter the list only after server creation succeeds, so that the list never presents fabricated local resources.
35. As a Session owner, I want a created Session summary to appear once and become current before sending, so that navigation remains coherent during the first Turn.
36. As a Session owner, I want stale Session-list loads not to resurrect a deleted Session, so that confirmed deletion remains authoritative locally.
37. As a Session owner, I want stale empty-list initialization not to create a second Session alongside first-send creation, so that loading and mutation cannot race into duplicate resources.
38. As a Session owner, I want switching Workspace during Session creation or deletion to prevent the old Workspace result from changing the new Workspace UI, so that asynchronous results respect Workspace isolation.
39. As a Session owner, I want Session ownership, Workspace membership, CSRF, and existing error-envelope rules to remain enforced, so that this client lifecycle change does not weaken security.
40. As a Session owner, I want rename, Fork, hard deletion, active-Turn rejection, and Session-list ordering to continue working for persisted Sessions, so that the temporary state does not alter established Session behavior.
41. As a keyboard user, I want composer submission from a temporary conversation to follow the same pending and disabled states as normal submission, so that duplicate actions are prevented consistently.
42. As a user of assistive technology, I want pending deletion and creation failures exposed through existing visible and accessible status surfaces, so that the new lifecycle remains operable without relying on list-row changes.
43. As a maintainer, I want temporary state represented explicitly rather than by a fake Session ID or fabricated Session summary, so that server-resource invariants remain trustworthy.
44. As a maintainer, I want one controller-owned transition model for new, select, delete, Workspace switch, and first send, so that asynchronous precedence is testable in one place.
45. As a maintainer, I want existing Session APIs to retain their contracts, so that this fix does not introduce an unnecessary combined create-and-send endpoint.
46. As a maintainer, I want obsolete automatic bootstrap and post-delete replacement creation paths removed, so that a second convention cannot recreate the bug later.

## Implementation Decisions

1. **Temporary conversation is explicit client state.** It is not a `SessionSummary`, does not carry a fake server ID, and is never sent to endpoints that require a persisted Session. The controller distinguishes a real current Session from the temporary conversation.

2. **There is exactly one temporary draft for the active Workspace.** Activating “new conversation” reuses it. No collection of temporary conversations, temporary tabs, or temporary Session-list rows is introduced.

3. **The Session list contains persisted resources only.** The temporary conversation is visible only through the main conversation panel. The existing “new conversation” action is its re-entry point after the user navigates to real history.

4. **All blank-entry paths converge.** Manual new-conversation activation, successful deletion of the still-current Session, and loading an empty Workspace enter the same temporary state. They do not call Session creation or bootstrap APIs.

5. **Empty-Workspace bootstrap is retired from client initialization.** Loading an empty Session collection no longer persists a default Session. The existing bootstrap server API and persistence association may remain only if another verified caller requires them; otherwise implementation should remove obsolete code rather than retain an unused second lifecycle.

6. **First send uses create-then-send.** The controller creates a normal `blank` Session through the existing creation contract, appends the returned summary once, activates the returned ID, and then invokes the existing Message/Turn submission flow with the exact temporary draft.

7. **No combined API is added.** Session creation and first message submission remain separate operations. If creation succeeds and message submission fails, the real empty Session remains selected and the normal composer retry behavior applies.

8. **Creation is single-flight.** While first-send creation is pending, repeated sends and repeated new-conversation activation cannot start another create request. Success transitions exactly once from temporary to persisted state.

9. **Creation failure is non-destructive.** The controller remains in temporary mode, retains the exact draft, exposes the existing Session error surface, and permits retry. It must not append a local Session summary or submit a Message.

10. **Draft preservation follows the confirmed boundaries.** Selecting real Sessions preserves the hidden temporary draft. Reactivating new conversation restores it. Page refresh does not restore it. Changing Workspace clears it. Successful deletion of the current Session also clears any prior temporary draft before entering a fresh temporary state.

11. **Current-delete navigation is completion- and intent-aware.** Deletion records the target and the navigation revision/current identity required to determine whether the user has navigated since submission. After success, it enters a fresh temporary state only if the deleted target is still the effective current Session and no newer navigation intent supersedes it. Otherwise it removes the target and preserves the latest selection and draft.

12. **Pending deletion blocks only its target.** The target Session cannot be selected while its DELETE request is pending. Other real Sessions and the new-conversation action remain available. This prevents the inverse race where a non-current target becomes current immediately before deletion completes.

13. **Deletion failure performs no local lifecycle transition.** The target remains in the list, selection and drafts remain unchanged, and the existing error/busy handling remains authoritative.

14. **Confirmed deletion cannot be undone by stale loads.** Session-list loading and mutations share a request-generation or equivalent freshness rule. A response started before a successful deletion cannot reinsert the deleted summary or overwrite a newer selection.

15. **Workspace isolation applies to every asynchronous continuation.** Results from list, create, delete, detail, and first-send preparation must verify that their Workspace generation is still current before mutating state.

16. **Persisted Session semantics remain unchanged.** The server-generated ID, ownership, membership authorization, default title, hard-delete behavior, active-Turn conflict, ordering, and response envelopes continue to apply to real Sessions.

17. **No database migration is required.** Temporary draft state is memory-only and no new persistence fields are introduced.

18. **Prior-spec override.** This specification supersedes the earlier Session Fork and deletion decision requiring successful deletion of the current Session to immediately create and select a persisted blank Session. It also supersedes tests that encode automatic empty-Workspace bootstrap or immediate persistence on the manual new-conversation action. All unrelated Fork, deletion, identity, authorization, and Card requirements remain in force.

19. **Obsolete paths are removed, not shimmed.** The controller must not retain a hidden replacement POST, automatic bootstrap fallback, fake local Session, deprecated alias, or dual “new conversation” implementation.

## Testing Decisions

1. Tests assert observable contracts: active conversation mode, visible draft, selected persisted Session, Session summaries, HTTP request count and order, submitted message content, error state, and navigation after asynchronous completion. Tests must not assert private helper names, internal signal layout, fake timers unrelated to behavior, CSS classes, or source text.

2. **Primary seam: the existing Workspace Controller behavior suite.** It is the highest practical seam for deterministic control over list, create, delete, detail, and send requests while observing public controller state. It should cover the complete transition model without adding a new abstraction solely for tests.

3. **Secondary seam: one focused Workspace Page integration path.** Extend the existing rendered-page test prior art to prove that the user-visible “new conversation” control activates the temporary composer without POSTing, and that first submit crosses into a real Session. Component-level tests remain limited to independent dialog behavior already covered elsewhere.

4. Controller tests must prove empty Workspace loading yields a usable temporary conversation and issues no bootstrap or create mutation.

5. Controller tests must prove manual new activation issues no create request, repeated activation reuses one draft, selecting a real Session preserves the hidden draft, and reactivation restores the exact text.

6. Controller tests must prove Workspace switching clears the draft and prevents stale asynchronous results from the previous Workspace from changing selection or Session summaries.

7. First-send tests must prove request ordering: exactly one Session create completes before exactly one message submission begins. The created Session must be appended and selected once.

8. First-send failure tests must distinguish creation failure from message failure. Creation failure retains temporary mode and draft and sends no message. Message failure after successful creation retains the real Session and follows existing send-error behavior.

9. Duplicate-action tests must issue rapid repeated submit/new actions while creation is pending and prove exactly one create request and at most one first message submission.

10. Current-delete tests must prove success removes the target, clears any prior temporary draft, enters a fresh temporary conversation, and issues no replacement create request.

11. Non-current-delete tests must prove success removes only the target while preserving the current Session, its draft, citation/navigation state, and the hidden temporary draft.

12. Navigation-race tests must hold DELETE pending, select another real Session, resolve DELETE, and prove the newer selection remains active with no create request.

13. Pending-target tests must hold DELETE pending and prove the target cannot be selected while other navigation remains available.

14. Delete-failure tests must prove the target remains listed and current selection plus all drafts remain unchanged for busy, not-found, and generic failures according to existing error semantics.

15. Stale-load tests must start a Session-list request before deletion, resolve deletion first, then resolve the stale list containing the deleted Session and prove it is not resurrected.

16. Existing route authorization and service deletion tests remain valid prior art and should not be duplicated. No server behavior changes are expected unless obsolete bootstrap code becomes unreferenced and is removed.

17. Existing Workspace Page rapid-double-click tests provide prior art for pending-action suppression. Existing controller tests for load generation, empty-list bootstrap, create activation, current deletion, non-current deletion, and draft preservation should be revised rather than paralleled with a second convention.

18. Implementation verification must run the narrow Workspace Controller and Workspace Page suites, TypeScript checking, and the repository substantial-change verification command.

## Out of Scope

- Multiple simultaneous temporary conversations or draft tabs.
- Displaying the temporary conversation as a Session-list row.
- Persisting temporary drafts in `localStorage`, IndexedDB, cookies, the database, or across page refreshes.
- Preserving temporary drafts across Workspace changes.
- Warning before discarding a draft on Workspace change or successful current-Session deletion.
- Atomically creating a Session and first Message in one server endpoint or database transaction.
- Automatically deleting a real Session when its first message submission fails.
- Changing Message streaming, retrieval, citation, title generation, Fork, rename, or Card semantics.
- Changing Session ownership, Workspace membership, CSRF, not-found concealment, or active-Turn authorization rules.
- Soft deletion, undo, recycle bin, bulk deletion, or adjacent-Session selection after current deletion.
- Persisting an empty Session merely because a user opened an empty Workspace or clicked “new conversation.”
- Redesigning the Session list, composer, or delete confirmation dialog beyond state and disabled behavior required by this lifecycle.

## Further Notes

- The duplicate-history bug is not only a double-click problem. It is a lifecycle race between unconditional post-delete replacement creation, empty-list bootstrap, stale list loading, and newer user navigation. Removing server persistence from blank-entry transitions eliminates the unnecessary creation race; freshness checks remain required for deletion and loading.
- “Temporary” describes persistence, not user value. The draft remains available while the user navigates among real Sessions in the same Workspace and current page lifecycle.
- A successfully created but empty Session after message-send failure is an accepted consequence of the chosen create-then-send boundary. This is distinct from proactively creating empty Sessions on navigation.
- The controller should use explicit resource/temporary state rather than overloading an empty string, synthetic UUID, or missing list item as an implicit mode. That keeps API preconditions and race handling reviewable.
