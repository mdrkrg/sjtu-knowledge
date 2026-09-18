# Provisioning Portal 课程管理能力规格

## Problem Statement

Provisioning Portal 已支持教师授权课程和管理员查看供给状态，但教师无法撤销自己的
Teacher Course Authorization，也无法暂停或恢复自己授权课程的同步；管理员同样无法对任一已授权课程暂停或恢复同步。

当前 Course Provisioning 仍以 Primary Teacher 为中心。显式授权关系、Active Sync Teacher、
WeKnora tenant `admin` 成员资格和 Course Workspace 生命周期没有可执行的撤销与自动接替协议。
直接增加页面按钮会产生以下风险：撤销后教师仍可访问 Course Workspace；最后一份授权被撤销时遗留外部资源；
暂停只改变 Portal 展示却不能阻止 daemon 领取任务；并发授权、撤销和同步相互覆盖。

## Solution

Provisioning Application 增加两组课程级管理能力：

1. 教师可以撤销自己的 Teacher Course Authorization。授权立即失效，系统可靠移除对应的 WeKnora tenant
   `admin` 成员资格；若仍有其他有效授权，则确定性选择新的 Active Sync Teacher，否则在当前同步结束后可靠删除
   Course Workspace。
2. 有效授权教师和管理员以同等效力操作同一个 Course Sync Pause 标识。暂停阻止新的内容同步和 roster
   convergence；恢复立即登记一个去重的完整同步需求。已开始的同步不被中断。

Portal 负责身份与权限校验、条件事务、状态变更、二次确认信息和追加式审计。Daemon 继续独占 WeKnora
副作用、任务领取、同步、删除和 DLQ 重试执行。所有外部副作用采用最终一致、可重试的命令协议。

教师与管理员课程页展示课程、Course Provisioning 状态、内容同步、成员同步、暂停详情、关键状态时间和授权摘要。
教师还可看到自己的授权或访问撤销状态；管理员可看到有效授权教师数量、失败步骤及只读 DLQ 诊断。

## User Stories

1. As an authorized teacher, I want to see every course I explicitly authorized, so that I can manage only courses for which I gave consent.
2. As an authorized teacher, I want to see my authorization state for each course, so that I know whether I can still administer its Course Workspace.
3. As an authorized teacher, I want to revoke my own course authorization, so that I can withdraw consent without disconnecting my entire Canvas account.
4. As an authorized teacher, I want revoking one course to leave my other course authorizations intact, so that a local decision has local scope.
5. As an authorized teacher, I want revoking one course to leave my shared Canvas Credential available to other authorized courses, so that unrelated synchronization continues.
6. As an authorized teacher, I want my authorization to become invalid as soon as revocation is accepted, so that Portal management access ends immediately.
7. As an authorized teacher, I want my WeKnora `admin` membership removed after revocation, so that authorization withdrawal also removes Course Workspace administration.
8. As a person who is both an authorized teacher and an enrolled student, I want revocation to retain independently justified `viewer` access, so that withdrawing teacher administration does not erase my student membership.
9. As an authorized teacher, I want to know when access removal is still running, so that asynchronous WeKnora convergence is not mistaken for completion.
10. As an authorized teacher, I want a safe failure message when access removal cannot complete, so that I can contact an administrator without seeing internal API details.
11. As an authorized teacher, I want the course to disappear from my management list after access removal completes, so that the list represents current management authority.
12. As an authorized teacher, I want to authorize the same retained Course Workspace again later, so that a previous revocation is not a permanent ban.
13. As a teacher revoking the last valid authorization, I want an explicit permanent-deletion warning, so that I understand the irreversible consequence.
14. As a teacher revoking the last valid authorization, I want a second confirmation step, so that an accidental click cannot delete indexed course knowledge.
15. As a teacher completing that confirmation, I want the server to recalculate remaining valid authorizations, so that a concurrently added authorization prevents unnecessary deletion.
16. As a teacher whose last authorization was revoked, I want to see a read-only Deletion State, so that I know the Course Workspace is being removed.
17. As a teacher whose Course Workspace deletion failed, I want a non-sensitive failure status, so that I know administrator intervention is required.
18. As an authorized co-teacher, I want the Course Workspace to remain when another teacher revokes authorization, so that my valid authorization and course knowledge are preserved.
19. As an authorized co-teacher, I want the system to select a replacement Active Sync Teacher automatically, so that synchronization does not wait for manual reassignment.
20. As an authorized co-teacher, I want replacement selection to be deterministic, so that concurrent workers reach the same result.
21. As an authorized teacher, I want to pause synchronization for one stable course, so that I can temporarily freeze Canvas-backed changes without revoking authorization.
22. As an authorized teacher, I want to resume a paused course, so that content and membership converge again.
23. As an authorized teacher, I want any other valid authorized teacher to resume the same pause, so that a pause is not owned by one person.
24. As an authorized teacher, I want newly added teacher authorization to preserve an existing pause, so that authorization changes do not silently override an operational decision.
25. As an authorized teacher, I want Course Workspace access to remain available while paused, so that existing knowledge can still be used.
26. As an authorized teacher, I want both Canvas content synchronization and roster convergence to stop while paused, so that “pause synchronization” has one unambiguous meaning.
27. As an authorized teacher, I want an optional pause reason, so that collaborators can understand the operational context without blocking urgent action.
28. As an authorized teacher, I want to see who changed the pause, when, and why, so that course administrators can coordinate.
29. As an authorized teacher, I want repeated pause or resume requests to succeed idempotently, so that retries and concurrent clicks are safe.
30. As an authorized teacher, I want resume to request a complete synchronization promptly, so that I do not wait for the next periodic sweep.
31. As an administrator, I want to list all authorized courses, so that I can govern any Course Provisioning independently of Canvas course visibility.
32. As an administrator, I want to pause any stable authorized course, so that I can respond to operational or governance concerns.
33. As an administrator, I want to resume any paused course with the same effect as a teacher, so that there is only one pause model to reason about.
34. As an administrator, I want pause and resume to operate per course, so that unrelated courses remain unaffected.
35. As an administrator, I want to see the number of valid teacher authorizations, so that I can assess continuity before investigating a course.
36. As an administrator, I want to see Course Provisioning state, synchronization state, pause details, and last successful synchronization, so that actions are based on current facts.
37. As an administrator, I want to see detailed access-removal and deletion failures, so that I can diagnose external side effects without exposing them to teachers.
38. As an administrator, I want to see failed revocation side effects and their retry eligibility, so that I can coordinate manual daemon recovery without mistaking Portal state for execution.
39. As an administrator, I want DLQ diagnostics to remain read-only in Portal, so that Portal requests never schedule or perform WeKnora mutations.
40. As an administrator, I want failed access removal to keep the teacher authorization revoked, so that infrastructure failure cannot restore withdrawn consent.
41. As an auditor, I want every effective authorization revocation recorded immutably, so that consent history remains available after resource deletion.
42. As an auditor, I want every effective pause and resume recorded immutably, so that operational state changes are attributable.
43. As an auditor, I want idempotent no-op requests excluded from state-change history, so that the log reflects facts rather than retries.
44. As an auditor, I want actor Canvas user ID, email snapshot, target course, time, outcome, and minimal metadata recorded, so that events are useful without storing credentials or student PII.
45. As a daemon worker, I want paused courses excluded from new content and roster claims, so that the persistent pause is enforced rather than cosmetic.
46. As a daemon worker, I want an already running synchronization to finish after pause, so that external side effects are not abandoned halfway.
47. As a daemon worker, I want queued synchronization demand retained but unclaimable while paused, so that work is not lost.
48. As a daemon worker, I want at most one outstanding synchronization demand per course, so that repeated resume operations do not duplicate external work.
49. As a daemon worker, I want a resume during an active run to request one follow-up run, so that changes accumulated during pause are eventually converged.
50. As a daemon worker, I want deletion to wait for an active synchronization to finish, so that synchronization and deletion never mutate the same Course Workspace concurrently.
51. As a daemon worker, I want new work blocked once the last authorization enters revocation, so that deletion cannot race with a newly claimed synchronization.
52. As a daemon worker, I want exhausted access-removal retries marked exhausted for manual action, so that failures do not create unbounded background load.
53. As a Portal user, I want unstable, reauthorizing, erroneous, or deleting courses to reject pause and resume, so that incompatible lifecycle states do not combine.
54. As a Portal user, I want stale concurrent commands to resolve from locked current state, so that one actor cannot overwrite daemon progress.
55. As a teacher disconnecting Canvas, I want every one of my authorizations processed independently, so that courses with replacement teachers survive and only orphaned Course Workspaces are deleted.

## Implementation Decisions

- Replace Primary Teacher ownership semantics with separate concepts:
  - Course Provisioning owns the Course Workspace lifecycle and external resource mapping.
  - Teacher Course Authorization represents one teacher’s revocable consent.
  - Active Sync Teacher identifies the currently selected usable Canvas Credential.
- A course may have multiple authorization cycles per teacher. Revocation closes the current authorization cycle; reauthorization creates a new cycle rather than rewriting history.
- Valid authorization requires an unrevoked Teacher Course Authorization, an active Canvas `TeacherEnrollment`, and a usable Canvas Credential when the teacher is considered for Active Sync Teacher.
- Active Sync Teacher failover is selected transactionally from valid candidates ordered by current authorization-cycle creation time and then a stable identifier.
- Revocation is authorized only when the actor’s Portal Identity matches the targeted Teacher Course Authorization. Administrators cannot revoke consent on a teacher’s behalf.
- Revocation and Account Disconnect use one course-level transition service. Account Disconnect applies that transition independently to every authorization backed by the credential.
- The revocation transaction locks the Course Provisioning and relevant authorization rows, invalidates the actor’s authorization, recalculates valid replacements, selects the successor or requests deletion, and appends the audit event.
- The final revocation request carries explicit permanent-deletion intent from the second confirmation. This is not a stale assertion that deletion must occur: the transaction recalculates remaining authorization and preserves the Course Workspace when a replacement now exists.
- Revocation immediately removes Portal management authority. WeKnora membership changes remain daemon-owned asynchronous side effects.
- Teacher membership convergence distinguishes authorization-backed `admin` access from roster-backed `viewer` access. Removing teacher authorization removes or downgrades `admin`; an independently active StudentEnrollment retains `viewer` access.
- Access removal has explicit pending, succeeded, and failed operational outcomes visible through course management queries. Failure never reactivates authorization.
- Access-removal and Course Workspace deletion commands expose their bounded retry and terminal exhaustion state through course management queries. Portal exposes that diagnostic state read-only; administrator and operator recovery occurs outside Portal through existing daemon operations.
- Course-management side effects (pause, resume demand, credential push, workspace deletion, and access removal) are level-triggered convergences owned by the daemon: attempts, backoff, and exhaustion are recorded on the affected entity, and the convergence never enqueues failed-side-effect entries. The failed-side-effect queue is reserved for replayable multi-step provisioning and roster membership work.
- Course Workspace deletion begins only when no valid Teacher Course Authorization remains. It blocks new work, waits for an active synchronization lease to finish, then reliably removes the exact mapped WeKnora resources.
- Completed Course Workspace deletion removes the course from the former teacher’s management list while retaining immutable audit records and the resource-mapping ledger required for reconciliation.
- Course Sync Pause is one boolean course-level fact. Teacher and administrator operations write the same fact with identical effect; there are no per-actor or governance-specific pause flags.
- Pause and resume permission is granted to either a valid Authorized Teacher Admin for that course or a Portal administrator. Pause and resume are available only for stable, fully provisioned courses not in reauthorization, error recovery, or deletion.
- Pausing and resuming are idempotent. A request already at the target state returns success without changing audit attribution or appending another state-change event.
- Every effective pause/resume stores an immutable event containing actor identity, actor email snapshot, timestamp, optional reason, previous state, and new state. Current pause state exposes the latest effective actor, time, and optional reason to valid course teachers and administrators.
- Pause gates both WeKnora Canvas data-source activity and daemon roster convergence. Existing Course Workspace content and membership are not changed merely because the course is paused.
- Pause does not cancel an in-progress synchronization. It prevents new claims after the current worker releases its course lease.
- Resume atomically clears the pause and records one course-level synchronization demand. The demand is retained but unclaimable if the course becomes paused again.
- Synchronization demand is a level-triggered fact, not an event queue: each course has at most one outstanding demand. If a run is active when demand is raised, one follow-up run remains required after that run completes.
- New authorization never clears Course Sync Pause. Only an explicit authorized resume changes it.
- Portal management commands use conditional database transactions and row locking. They never overwrite daemon-owned resource mappings, errors, leases, or unrelated lifecycle state.
- Portal APIs return stable domain outcomes: success including idempotent success, forbidden actor, invalid lifecycle state, stale/conflicting transition, final-revocation confirmation required, and accepted asynchronous convergence.
- Teacher course summaries include course identity and term metadata, Course Provisioning state, synchronization state, Course Sync Pause details, last successful synchronization, the actor’s authorization state, and revocation/deletion transition state.
- Administrator summaries expose the same synchronization facts plus valid authorization count. Detailed views may expose failed operation, retries, and next retry time, but never retry controls, token material, DLQ payload, or student PII.
- A dedicated immutable authorization-revocation history is retained even when the current authorization relation or Course Workspace disappears. Existing Portal audit storage remains the common audit boundary.
- Shared schema and repository contracts are extended in the common provisioning core so Portal and daemon consume one definition. Portal-only identity and audit tables remain owned by Portal.
- The existing independent-process boundary remains unchanged: Portal writes commands and state; daemon claims and executes external side effects.

## Testing Decisions

- The preferred highest behavioral seam is the course-management application service operating against a transaction-capable store and a command sink. This single seam covers teacher and administrator commands, authorization checks, state transitions, idempotency, audit output, replacement selection, and emitted daemon work without coupling tests to HTTP or SQL structure.
- Route tests remain thin contract tests for session identity, request validation, status mapping, and response redaction. They do not duplicate transition matrices already covered at the application-service seam.
- Daemon behavior is tested at its existing sweep/replay/pipeline seams with in-memory dependencies: paused claim exclusion, retained synchronization demand, one follow-up run, teacher membership removal or downgrade, deterministic Active Sync Teacher handoff, deletion after lease release, and DLQ replay.
- PostgreSQL repository tests cover only behavior that requires the real database: row-lock/conditional-update races, unique outstanding synchronization demand, authorization-cycle persistence, pause idempotency, immutable audit insertion, and claim queries excluding paused/deleting courses.
- UI tests cover observable action availability and irreversible confirmation: stable versus ineligible courses, final-authorization warning, read-only revocation/deletion transitions, status redaction, and idempotent submission feedback.
- Good tests assert externally observable domain behavior: effective permissions, final persisted state, selected successor, emitted command, audit event, visible status, and external gateway calls. They do not assert private helper calls, SQL text, table-column ordering, or component implementation structure.
- Concurrency tests use controlled transactions or leases rather than timing sleeps. Required races include replacement authorization arriving during final-revocation confirmation, pause racing with claim, resume racing with an active run, and duplicate pause/resume requests.
- Revocation tests cover: non-last authorization, last authorization, concurrent replacement, actor mismatch, independent viewer membership, WeKnora removal failure, retry exhaustion, reauthorization after revocation, and Account Disconnect across mixed courses.
- Pause tests cover: teacher and administrator equivalence, optional reason, audit visibility, no-op idempotency, both synchronization categories blocked, running work allowed to finish, queued work retained, resume demand deduplication, and authorization added while paused.
- Prior art is the existing teacher authorization transaction tests for store-driven domain behavior, roster sweep tests for Canvas/WeKnora convergence, DLQ replay tests for retry semantics, PostgreSQL repository tests for claims, and route tests for Portal identity boundaries.
- Verification of the completed feature must include a real Portal smoke scenario: authorize two teachers, pause and resume from different actor types, revoke the Active Sync Teacher and observe handoff, then revoke the final authorization and observe Deletion State. The daemon must be run to prove corresponding WeKnora side effects and final states.

## Out of Scope

- A global pause/resume switch affecting all courses at once.
- Separate teacher and administrator pause flags or precedence rules.
- Per-teacher pause ownership or requiring the initiating actor to resume.
- Interrupting or forcibly terminating a synchronization already in progress.
- Pausing only content or only roster convergence; Course Sync Pause covers both.
- Pausing courses still provisioning, awaiting reauthorization, in error recovery, or deleting.
- Administrator-initiated teacher authorization or consent revocation.
- Automatic authorization of every Canvas teacher; only explicit Teacher Course Authorization grants WeKnora `admin` membership.
- Retaining `admin` access after authorization revocation.
- Deleting or disabling a teacher’s global WeKnora user to revoke one course.
- Direct WeKnora mutations from Portal request handlers.
- Synchronous Course Workspace deletion inside the revocation HTTP request.
- Restoring authorization because an external access-removal operation failed.
- Exposing credentials, student roster PII, raw DLQ payloads, or internal external-API errors to teachers.
- Changing Canvas Instance scope; this specification continues to assume the current single instance.
- Governance Archive behavior beyond the existing glossary definition.

## Further Notes

- This specification supersedes the earlier Provisioning Portal first-release exclusions for teacher revocation, pause/resume, and Active Sync Teacher replacement. The original independent Portal/daemon ownership boundary remains authoritative.
- `Course Workspace` is the product-domain aggregate for one Canvas Course Reference. Its current external realization includes a WeKnora tenant, knowledge base, and Canvas data source; it is not a synonym for only one of those resources.
- “Authorization immediately expires” and “WeKnora access is immediately removed” cannot be made atomic across PostgreSQL and WeKnora. The accepted model is immediate Portal denial plus explicit, reliable, observable eventual removal of WeKnora membership.
- Existing Primary Teacher schema and documentation are migration inputs, not the target model. Implementation must perform a clean cutover of all callers and remove Primary Teacher-only reauthorization, retention, and archive assumptions rather than adding compatibility aliases.
- No new ADR is required for the feature itself: the hard process-boundary decision is already recorded by the independent Provisioning Portal ADR. If implementation discovers that reliable command delivery requires changing that boundary rather than extending the shared database protocol, that separate trade-off requires an ADR before code proceeds.
