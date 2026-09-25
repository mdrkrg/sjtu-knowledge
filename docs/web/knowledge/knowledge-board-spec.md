# Workspace 内个人知识卡片规格

- 状态：Ready for implementation
- 更新日期：2026-07-29
- 适用范围：Web application
- 取代：Workspace 共享知识卡片 MVP 规格（2026-07-27）

## Problem Statement

当前 Card 属于 Workspace：同一 Workspace 的成员读取同一组 Card，Card 的排序也在成员之间共享，创建、修改、删除和排序受 Workspace 写权限控制。然而，Card 的来源 Session 属于用户；只有 Session owner 能读取该 Session 并跳转到来源 Message。

这造成了归属模型冲突：其他成员可以看到共享 Card，却不能可靠地打开它的来源；Card 暴露了来自私人 Session 的内容和存在性；viewer 虽然能维护自己的 Session，却不能保存和管理自己的 Card。用户需要 Card 与 Session 使用一致的个人归属边界，同时保留 Workspace 作为内容组织上下文。

## Solution

Card 改为 **Workspace 内个人数据**。每张 Card 同时归属于一个 Workspace 和创建它的用户。用户在某个 Workspace 中只能读取、创建、修改、删除、排序并打开自己的 Card；Workspace owner 和其他成员没有额外访问权。

所有 active Workspace member（包括 viewer）都可以管理自己的 Card，因为个人 Card 操作不修改 Workspace 共享内容。创建 Card 时，来源 Session 和 Message 必须属于当前用户及当前 Workspace。Card 内容仍可独立编辑，来源锚点仍不可变。来源 Session 或 Message 删除后，Card 继续保留并显示来源不可用。

现有 Card 根据来源 Session owner 迁移；无法可靠确定 owner 的 Card 被删除。成员退出或被移出 Workspace 后，系统在外部成员关系变更成功后 best-effort 删除其本地 Card。

## User Stories

1. As a Workspace member, I want my Cards to be private to me, so that content saved from my private Sessions is not exposed to other members.
2. As a Workspace member, I want my Cards to remain grouped by Workspace, so that switching Workspace also switches the personal Board context.
3. As a Workspace member, I want the Board to show only my Cards in the active Workspace, so that every visible Card belongs to a Session I am authorized to open.
4. As a member of multiple Workspaces, I want separate personal Card collections in each Workspace, so that material from different contexts does not mix.
5. As a Workspace owner, I want my personal Cards to remain separate from members' Cards, so that administrative status does not grant access to private Session-derived content.
6. As a Workspace admin, I want no special access to members' Cards, so that Card privacy does not depend on Workspace role.
7. As a contributor, I want to create Cards from my own Sessions, so that I can retain useful excerpts while working in a shared Workspace.
8. As a viewer, I want to create Cards from my own Sessions, so that read-only Workspace permissions do not prevent me from managing personal data.
9. As a viewer, I want to edit my own Cards, so that I can refine my notes without modifying shared Workspace content.
10. As a viewer, I want to delete my own Cards, so that I control my personal saved content.
11. As a viewer, I want to reorder my own Cards, so that I can organize them independently of Workspace write permissions.
12. As a Workspace member, I want Card creation to require an active membership, so that former or unrelated users cannot store data under a Workspace.
13. As a Workspace member, I want a Card created from a selected Message to belong implicitly to my authenticated identity, so that clients cannot assign Cards to another user.
14. As a Workspace member, I want Card API responses to omit owner identifiers, so that the client receives no redundant personal identifier and cannot use it as an authorization signal.
15. As a Workspace member, I want a Card source to be restricted to my Session in the active Workspace, so that every newly created Card has an authorized source.
16. As a Workspace member, I want Card creation rejected when the source Session belongs to another user, so that another user's private conversation cannot become my Card source.
17. As a Workspace member, I want Card creation rejected when the source Session belongs to another Workspace, so that Workspace boundaries remain intact.
18. As a Workspace member, I want Card creation rejected when the source Message does not belong to the supplied Session, so that source anchors cannot be forged.
19. As a Workspace member, I want to select non-empty text within one Message and use it as the initial Card content, so that Card creation remains fast and grounded.
20. As a Workspace member, I want to edit selected text before saving, so that the Card can express the note I intend to retain.
21. As a Workspace member, I want Card content limited to 5,000 Unicode code points, so that validation remains consistent for all writing systems.
22. As a Workspace member, I want blank or overlong Card content rejected, so that invalid Cards are never persisted.
23. As a Workspace member, I want failed Card creation to leave my conversation and existing Cards unchanged, so that personal note failures do not disrupt chat.
24. As a Workspace member, I want Card content edits to preserve the source Session and Message, so that editing a note does not silently retarget its evidence.
25. As a Workspace member, I want source fields rejected by the Card update endpoint, so that source anchors remain immutable.
26. As a Workspace member, I want deleting a Card to affect only my Card, so that another member's data cannot be changed by an ID collision or guessed identifier.
27. As a Workspace member, I want my remaining Card positions compacted after deletion, so that my ordering stays contiguous.
28. As a Workspace member, I want Card positions calculated within my own collection, so that another member's Cards cannot create gaps or ordering conflicts.
29. As a Workspace member, I want reordering to accept exactly the IDs in my current personal Card collection, so that foreign, missing, or duplicate IDs cannot corrupt the order.
30. As a Workspace member, I want another member's Card ID to return not found for read-source, update, and delete operations, so that the Card's existence is not disclosed.
31. As a Workspace member, I want a Card ID from another Workspace to return not found, so that Workspace boundaries are not disclosed or crossed.
32. As a Workspace member, I want the same not-found behavior regardless of whether a Card is absent, foreign, or owned by another member, so that error responses do not become an ownership oracle.
33. As a Workspace member, I want clicking my Card to open its source Session and load the target Message, so that I can return to the original context.
34. As a Workspace member, I want source navigation to continue working after I edit Card content, so that the immutable anchor remains useful.
35. As a Workspace member, I want a Card to remain readable after its source Session or Message is deleted, so that deleting conversation history does not also erase my note.
36. As a Workspace member, I want an unavailable source to display one generic state, so that missing and inaccessible source details are not disclosed.
37. As a Workspace member, I want deleting a Session to warn that its Cards remain while their source becomes unavailable, so that deletion consequences are clear.
38. As an existing user, I want anchored Cards migrated to the owner of their source Session, so that valid personal notes survive the scope change.
39. As an existing user, I want migrated Card ordering recalculated per Workspace and user, so that each resulting personal Board has a valid contiguous order.
40. As a privacy-conscious user, I want legacy Cards without a trustworthy source owner deleted during migration, so that ambiguous shared data is not assigned to the wrong person.
41. As a Workspace member leaving a Workspace, I want my Cards in that Workspace deleted after the membership change succeeds, so that inaccessible personal data is normally removed.
42. As a Workspace admin removing a member, I want that member's Cards in the Workspace cleaned up after removal succeeds, so that former-member data is normally removed.
43. As a user leaving a Workspace, I want membership removal to remain successful if local Card cleanup fails, so that an irreversible external success is not reported as a failed leave operation.
44. As an operator, I want Card cleanup failures recorded as structured errors with Workspace and user context, so that residual data can be found and removed manually.
45. As an operator, I accept that departure cleanup is best-effort without a retry queue, so that this change does not introduce a background job system.
46. As a returning member, I understand that a rare cleanup failure may make residual Cards visible again after rejoining the same Workspace, so that the consistency limitation is explicit.
47. As an API client, I want all Card writes to retain existing CSRF protection, so that personal scope does not weaken request security.
48. As an API client, I want Card collection and item operations to derive the owner from the authenticated principal, so that request bodies and query parameters cannot override ownership.
49. As a maintainer, I want Card authorization expressed by a consistent `(workspace, user, card)` scope in the persistence service, so that every operation has the same privacy boundary.
50. As a maintainer, I want Card privacy enforced server-side even if the UI renders an incorrect command, so that client behavior is not a security boundary.

## Implementation Decisions

- A Card is scoped by `(workspace_id, user_id)`. `workspace_id` remains part of the model; this is not a user-global Card collection.
- The Card table gains a required `user_id` column.
- The unique ordering constraint changes from `(workspace_id, position)` to `(workspace_id, user_id, position)`.
- Card list, create, update, delete, source, and reorder operations receive the authenticated principal's user ID and jointly scope persistence operations by Workspace and user.
- Card owner is always derived from the authenticated principal. No Card request accepts `user_id` from the client.
- The public Card response contract remains unchanged and does not expose `user_id`.
- Collection reads require valid active Workspace membership but do not require Workspace write access.
- Create, update, delete, and reorder require valid active Workspace membership and CSRF protection but do not call the Workspace write-role authorization check. Owner, admin, contributor, and viewer have the same rights over their own Cards.
- Item lookup, mutation, deletion, and source lookup jointly filter `workspace_id`, authenticated `user_id`, and Card ID.
- A missing Card, a Card in another Workspace, and another user's Card all produce the existing Card-not-found response. The API must not distinguish these cases.
- Card ordering is private. Position allocation, reorder validation, deletion compaction, and uniqueness operate only within one `(workspace_id, user_id)` collection.
- Reorder accepts a complete permutation of the authenticated user's current Card IDs in the Workspace. Duplicate, missing, or foreign IDs invalidate the request without changing any order.
- Card creation continues to require immutable `source_session_id` and `source_message_id` values.
- Source validation requires the Session ID, Message ID, authenticated user ID, and path Workspace ID to match. The existing Session ownership seam already enforces these dimensions and remains the source of truth.
- Card updates continue to accept only `content`; source anchors, ownership, Workspace, position, and timestamps are server-controlled.
- Content remains trimmed, non-empty, and limited to 5,000 Unicode code points.
- Source navigation first resolves the Card in the authenticated user's scope, then loads the bounded Session window for the immutable source Message.
- Deleting a Session does not delete Cards. Existing nullable source behavior remains: the Card content is readable and source navigation returns the generic source-unavailable response.
- The migration rebuilds or alters Card storage so every surviving row has a non-null owner.
- Migration ownership is derived by joining `source_session_id` to the source Session and using that Session's `user_id`. A source must be trustworthy under the Card's Workspace: the Session Workspace must equal the Card Workspace.
- Cards with a null source, missing source Session, or cross-Workspace/inconsistent source are deleted during migration rather than assigned heuristically.
- Surviving Cards are assigned contiguous positions independently for each `(workspace_id, user_id)` collection. Their relative order follows the previous position, with a deterministic Card ID tie-breaker if needed.
- Removing a member and leaving a Workspace remain external WeKnora membership operations. Local Card deletion runs only after the external operation succeeds.
- Departure cleanup deletes all Cards for the affected `(workspace_id, user_id)` pair.
- Departure cleanup is best-effort. A cleanup failure does not change a successful leave/remove response into an error because the external membership change cannot be atomically rolled back.
- Cleanup failure emits a structured error containing the operation, Workspace ID, affected user ID, and underlying error. Card content and secrets must not be logged.
- No persistent cleanup queue or automatic retry mechanism is introduced. Operators handle exceptional residual rows from structured logs.
- The UI no longer hides Card creation or Card mutation controls from viewers. Card saving state still prevents concurrent conflicting local actions.
- Existing Card presentation, editable creation dialog, source navigation, loading/error states, drag ordering, and accessible move controls remain.
- Existing language should describe a personal collection where scope matters. Empty-state copy should not imply that the Board is shared by the Workspace.

## Testing Decisions

- Tests assert externally observable behavior and security boundaries, not SQL text, private helper calls, or component implementation details.
- The highest practical seam is the existing Workspace page interaction test. It covers selecting Message text, creating and editing a Card as a viewer, switching to the Card panel, seeing the saved Card, and opening the source Message.
- Workspace page tests also retain coverage for invalid selections, unavailable sources, stale source responses after Workspace or Session changes, and source navigation ordering.
- Existing Card API route tests cover authenticated identity propagation, active membership, viewer access, CSRF, input validation, unchanged response shape, and generic not-found behavior for another user's Card.
- Collection route tests verify that listing and reordering are user-scoped and that Workspace write-role authorization is no longer required.
- Item and source route tests verify that the authenticated user ID reaches the Card service and that another user's Card is indistinguishable from a missing Card.
- Existing Card service integration tests against SQLite cover persistence invariants: two users may both have position zero in one Workspace; list returns only one user's Cards; update/delete/source cannot cross user scope; delete compacts only that user's positions; reorder validates and changes only that user's complete collection.
- Migration integration tests apply the committed migration chain and verify owner backfill from same-Workspace source Sessions, deletion of orphaned/inconsistent Cards, non-null ownership, the new composite uniqueness constraint, and deterministic per-user position normalization.
- Existing collaboration route tests cover member removal and self-leave. They verify the observable sequence that local cleanup is not attempted before successful external removal, successful removal triggers cleanup for the affected user, and cleanup failure still returns success while emitting a structured error.
- UI component tests continue to cover Card loading, empty, error, edit, delete, accessible move, drag reorder, and unavailable-source states. Role-based hiding assertions are updated because viewer members can now manage their own Cards.
- No new browser E2E seam is required. The existing service, route, and Workspace page seams provide deterministic multi-user isolation and user-facing coverage without introducing dual-user browser authentication infrastructure.
- Focused Card service, route, collaboration route, controller, and Workspace page tests are required. Type checking and the repository's substantial-change verification command must pass before implementation is complete.

## Out of Scope

- User-global Cards that appear across all Workspaces.
- Sharing, publishing, transferring, or assigning a personal Card to another user.
- Workspace owners or admins reading, editing, exporting, or moderating members' personal Cards.
- A shared Workspace Board alongside the personal Board.
- Copying a personal Card into a separate shared artifact.
- Restoring intentionally deleted orphaned legacy Cards.
- Exporting Cards before leaving a Workspace.
- Reliable distributed transactions between WeKnora membership state and local Card storage.
- A persistent cleanup queue, scheduled retry worker, or automatic reconciliation of failed departure cleanup.
- Preventing Workspace departure when Cards exist.
- Cascading Card deletion when a source Session or Message is deleted.
- Changing Session scope or making Sessions shared.
- Character-level source offsets, recreating the original selection highlight, or multiple/discontinuous Message selections.
- AI generation, summarization, rewriting, clustering, tagging, recommendation, Canvas, graph, or learning-progress features.
- Changing Card content length, immutable-anchor semantics, or existing CSRF policy.

## Further Notes

- This specification supersedes the previous decision that Card is Workspace-shared and that Card mutation requires Workspace write access.
- Privacy depends on server-side joint scoping, not on filtering a shared result in the client.
- The chosen departure cleanup policy explicitly favors truthful membership responses over pretending local and external state are atomic. The accepted residual-data risk must remain visible in operational logs and implementation review.
- The migration is intentionally destructive only for Cards whose owner cannot be proven from a same-Workspace source Session. This avoids silently disclosing legacy content to an arbitrary Workspace owner.
- A future shared-Card feature should introduce an explicit publication or copy model rather than weakening the owner scope defined here.
