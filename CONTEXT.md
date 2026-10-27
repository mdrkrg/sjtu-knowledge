# Verification

The verification context defines what a passing result proves and which execution environments participate in that proof.

## Language

**Merge Gate**:
The Hermetic Test and Database Test sets that every merge request must pass. A green Merge Gate proves both sets passed, but does not prove Browser Test or Stream Recovery Test behavior.
_Avoid_: CI passed, all tests passed

**Hermetic Test**:
A test whose resources live entirely inside its process and that cannot establish process-external connections, including loopback connections.
_Avoid_: Unit test, no-dependency test

**Local Environment Test**:
A non-gating test that uses a developer-controlled process-external resource and is run at the developer's discretion.
_Avoid_: Integration test, CI test

**Database Test**:
A gating test that verifies behavior against an isolated PostgreSQL instance supplied by the execution environment.

**Browser Test**:
A Local Environment Test that verifies browser-visible behavior with controlled application responses.

**Stream Recovery Test**:
A Local Environment Test that verifies recovery across browser, application, persistence, and streamed-provider interactions.
# Knowledge Retrieval

This context defines how retrieved knowledge becomes generation context and source-backed citations.

## Language

**Retrieval Scope**:
The explicitly authorized set of knowledge bases, documents, and knowledge-base-bound tags searched for a query.
_Avoid_: Search range, implicit tag ownership

**Retrieval History**:
Prior user and assistant messages supplied to query understanding; only complete query/answer rounds are eligible for multi-turn rewriting.
_Avoid_: Chat transcript

**Content Segment**:
A retrieval result portion with its own source identity and range. A non-zero range is exact source evidence; `[0, 0)` marks text without a trustworthy source location.
_Avoid_: Content partition, global content offset

**Citation Unit**:
A semantic unit derived within one source-backed Content Segment that can be cited and highlighted independently.
_Avoid_: Result sentence

**Uncitable Context**:
Retrieved text retained for answer generation without a trustworthy source range, and therefore ineligible for citation or highlighting.
_Avoid_: Citation fallback

**Retrieval Result**:
A backend-ranked result containing a chat-oriented content projection and zero or more independent Content Segments.
_Avoid_: Source document

## Course Provisioning Language

**Canvas Instance**:
A separately administered Canvas environment whose course identifiers are unique only within that environment.
_Avoid_: Canvas environment, deployment mode

**Canvas Course Reference**:
The stable identity of a course, composed of its Canvas Instance and Canvas course identifier. It uniquely maps to one Course Workspace.
_Avoid_: Course ID, globally unique Canvas ID

**Course Workspace**:
The Workspace dedicated to one Canvas Course Reference and its authorized course community and knowledge.
_Avoid_: Course tenant, personal Workspace

**Provisioning Application**:
The independently deployed application that owns course authorization, provisioning state, Canvas credentials, governance, and roster convergence.
_Avoid_: Web module, Canvas sync page

**Provisioning Portal**:
The browser-facing part of the Provisioning Application that hosts teacher authorization and administrator governance while sharing provisioning state with background processing.
_Avoid_: Canvas sync page, daemon UI, main Web admin

**Portal Identity**:
The Canvas-backed identity that owns a Provisioning Portal session; Canvas user ID identifies the authenticated session, while the verified Canvas profile email is the stable key used by administrator authorization, course authorization, and credentials. WeKnora account and membership are keyed by the SIS-derived synthetic email, separate from this profile email.
_Avoid_: jAccount identity, manually entered login email, Canvas Credential

**Course Provisioning**:
The lifecycle of one Course Workspace's Canvas-backed supply, independent of any one teacher's authorization relationship.
_Avoid_: Grant row, teacher-owned course

**Teacher Course Authorization**:
One teacher's explicit, revocable consent for one Canvas Course Reference. A course may have multiple valid teacher authorizations, and only teachers who remain in an active `TeacherEnrollment` may retain Course Workspace admin access or serve as Active Sync Teacher.
_Avoid_: Implicit instructor membership, single course grant

**Active Sync Teacher**:
The authorized teacher whose Canvas Credential currently drives the Course Workspace's file synchronization and roster refresh; another valid authorization is selected automatically when this one ends.
_Avoid_: Canvas Primary Teacher, course owner, co-primary teacher

**Reauthorization State**:
A Course Provisioning state with no usable authorized teacher credential; existing indexed knowledge remains accessible during a 30-day recovery window, while Canvas synchronization and roster convergence stop, then the Course Workspace is permanently deleted if unrecovered.
_Avoid_: Explicit revocation with a replacement authorization, indefinite archival, active synchronization

**Authorized Teacher Admin**:
A teacher with a valid Teacher Course Authorization who is a Course Workspace admin and may request synchronization, while never replacing the Active Sync Teacher directly.
_Avoid_: Automatically imported teacher, credential owner

**Consent Record**:
The durable record of a teacher's explicit course selection, consent policy version, and confirmation time for a Canvas Course Reference; token refresh and roster polling do not create new consent.
_Avoid_: OAuth login, inferred authorization, refresh consent

**Provisioning Administrator Allowlist**:
The Portal-managed set of normalized Canvas profile email addresses permitted to perform Provisioning governance operations, initially bootstrapped from deployment configuration; membership does not require Teacher Course Authorization.
_Avoid_: Canvas account administrator, teacher authorization, Canvas user ID allowlist

**Local Secret Environment**:
The untracked local `.env` source for Canvas OAuth, WeKnora platform access, PostgreSQL, and token-encryption secrets; committed examples contain names and safe placeholders only.
_Avoid_: checked-in credentials, browser configuration

**Governance Audit Event**:
An append-only, redacted record of a governance action or irreversible workspace deletion, retained independently of deleted course resources for one year.
_Avoid_: application log, credential audit, tenant-owned history

**Roster Snapshot**:
The minimal local course-membership record used to converge WeKnora access and confirm consecutive Canvas absences. An Authorized Teacher Admin may inspect each student's email, 学工号 (the Canvas SIS user ID, shown as "学工号" in the Portal), and membership status for that course, plus the course-level last successful roster synchronization time; the snapshot does not claim real-time Canvas membership and exposes no infrastructure identifiers. A departed student's identifying fields are deleted after 30 days.
_Avoid_: Canvas enrollment archive, real-time Canvas roster, permanent student directory

**Course Health Pause**:
An automatic stop of Canvas synchronization and roster convergence caused by an unhealthy course or teacher enrollment; existing Course Workspace access remains, and only this pause source may auto-resume after health recovers.
_Avoid_: consent revocation, governance pause, deletion

**Provisioning Job Progress**:
The UI-visible progress of persisted Course Provisioning Steps through initial sync acceptance; it may time out into background processing and never claims that Canvas files finished indexing.
_Avoid_: synchronous indexing, completed sync, browser-bound job

**Canvas Credential**:
The encrypted access and refresh credential durably stored under the Canvas profile email only after that user confirms at least one Teacher Course Authorization. Later course authorizations reuse it; ordinary OAuth login leaves a usable credential unchanged. The deployment assumes each Canvas user ID remains bound to one stable profile email.
_Avoid_: Portal login token, role-specific token, per-course credential, unconditional login rotation

**Authorization Session**:
A short-lived, one-time Canvas OAuth interaction that binds a browser, Canvas Instance, and callback state. It establishes the Portal Identity and may hold its encrypted token for at most ten minutes to create the first credential after course confirmation or replace a credential proven unusable; otherwise the temporary token is discarded at expiry.
_Avoid_: separate identity provider login, durable login credential, browser-held token

**Provisioning Step**:
One persisted, retryable side effect in creating or updating a Course Workspace, with its external identifier and outcome recorded independently.
_Avoid_: all-or-nothing provisioning transaction

**Provisioning Platform Credential**:
The backend-only WeKnora platform API credential used to perform Course Workspace supply operations; it is deployment-managed and never exposed to browsers or stored with course state.
_Avoid_: student API key, Canvas credential, shared Web key

**Canvas OAuth Scope Configuration**:
An optional deployment setting controlling the read-only Canvas permissions requested by the Provisioning OAuth App; an empty value preserves the Canvas Developer Key default.
_Avoid_: teacher-selected scope, account-level credential

**Provisioning Acceptance**:
The point at which all required WeKnora resources and Canvas credentials have been accepted and the initial asynchronous sync has been queued; it is not proof that indexing completed.
_Avoid_: indexed, synchronized, ready

**Term Metadata**:
Canvas term information displayed and recorded with a Course Provisioning, but not an authorization gate in the MVP; explicit teacher selection is sufficient.
_Avoid_: term allowlist, academic-period gate

**Authorized Course Set**:
The default-deny set of active Canvas courses a teacher explicitly selects from their own token-visible course list; no account-wide course discovery expands it.
_Avoid_: discovered courses, administrator course catalog

**Teacher Identity Profile**:
The Canvas `/users/self/profile` result used after OAuth: Canvas user ID identifies the authenticated Portal session, while `primary_email` is the stable key for administrator authorization, credentials, and course authorization. WeKnora account and membership are keyed by the SIS-derived synthetic email, not by `primary_email`. The deployment assumes this binding does not change during normal operation.
_Avoid_: jAccount identity, manually entered email, inferred instructor identity

**Course Authorization Revocation**:
A teacher's explicit withdrawal of consent for one course, immediately ending the authorization and asynchronously removing that teacher's WeKnora tenant `admin` membership with reliable retries. The person retains only access independently justified by another active course membership, such as a Canvas StudentEnrollment; if another valid Teacher Course Authorization exists it becomes Active Sync Teacher, otherwise the Course Workspace is permanently deleted after any in-progress synchronization finishes.
_Avoid_: pause, retaining admin access, archival, recoverable reauthorization

**Account Disconnect**:
A teacher's explicit withdrawal of their Canvas Credential and every Teacher Course Authorization backed by it. Each affected course independently selects another valid authorization as Active Sync Teacher or, when none remains, permanently deletes its Course Workspace after any in-progress synchronization finishes.
_Avoid_: token refresh failure, course-only revocation, Primary Teacher deletion

**Deletion State**:
The irreversible Course Provisioning state entered when the last valid Teacher Course Authorization is explicitly revoked or a recovery window expires; new work stops while the exact Course Workspace is reliably deleted.
_Avoid_: Archived, paused, locally forgotten

**Course Sync Pause**:
A single course-level, reversible stop of Canvas content synchronization and roster convergence while existing Course Workspace access remains available. Any teacher with a valid Teacher Course Authorization for the course or any administrator may idempotently set or clear the same pause flag; the actor, time, and optional reason are audit facts, not independent pause conditions.
_Avoid_: Teacher Sync Pause, Governance Pause, per-actor pause, authorization revocation, workspace suspension

**Governance Archive**:
A reversible administrator-controlled state that stops synchronization and roster convergence while retaining the Course Workspace, members, and read-only access.
_Avoid_: deletion, teacher consent revocation

**Controlled Provisioning Recovery**:
An administrator-reviewed recovery of a failed initial Course Provisioning performed manually through daemon operations outside the Portal. The Portal exposes read-only diagnostic state; teachers receive a support-facing failure reference but cannot initiate recovery or inspect internal steps.
_Avoid_: Teacher retry, Portal DLQ control, automatic DLQ consumption, reauthorization, resync

**Course Resync Request**:
An authorized teacher's request to submit a new Canvas content synchronization for an active Course Provisioning using its current Active Sync Teacher credential.
_Avoid_: Provisioning retry, roster sweep, reauthorization

**Teacher Course Center**:
The single teacher-facing view of the union of current Canvas teacher-visible courses and courses with a local Teacher Course Authorization or Course Provisioning state. It presents authorization, Course Workspace availability, synchronization, and pause state together so actions remain grounded in one course context.
_Avoid_: Separate authorization page, authorized-only course list, Canvas-only course list

**Course Workflow Demonstration**:
An in-place, in-memory teacher guide with fictional courses and people that explains authorization and management without changing any real Teacher Course Authorization, Canvas Credential, or Course Workspace.
_Avoid_: Test course, real course operation, sandbox authorization

**Portal Reauthorization**:
Any still-authorized teacher's successful Canvas reauthorization for a Course Provisioning in Reauthorization State. The new usable credential makes that teacher Active Sync Teacher and resumes the existing Course Provisioning without creating another one.
_Avoid_: Primary Teacher recovery, new Course Provisioning, administrator-supplied consent
