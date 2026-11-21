/**
 * Canonical dlq operation names for the provisioning pipeline. Every step
 * that can fail and be replayed is named here once so the pipeline, the
 * sweep, and the dlq replay agree on the same strings.
 */
export const PipelineStep = {
  findTenant: "find_tenant",
  createTenant: "create_tenant",
  loadPendingTeachers: "load_pending_teachers",
  addTeacherMember: "add_teacher_member",
  findKnowledgeBase: "find_knowledge_base",
  createKnowledgeBase: "create_knowledge_base",
  findDataSource: "find_datasource",
  createDataSource: "create_datasource",
  loadToken: "load_token",
  putCredentials: "put_credentials",
  resumeDatasource: "resume_datasource",
  triggerSync: "trigger_sync",
  /** Capturing the Canvas LTI context id and SIS course id onto the grant. */
  backfillLtiContextId: "backfill_lti_context_id",
  /** Persisting a completed step's mapping to the grants table. */
  persistTenant: "persist_tenant",
  persistKnowledgeBase: "persist_knowledge_base",
  persistDataSource: "persist_datasource",
  /** Persisting a teacher row as active after their membership was granted. */
  markTeacherActive: "mark_teacher_active",
  /** Persisting the final pending -> active transition. */
  persistActive: "persist_active",
} as const;

/**
 * Fallback operation for a failure with no pipeline step attribution. Replay
 * treats it as a full course pipeline rerun rather than an unknown operation.
 */
export const PROVISION_COURSE_OPERATION = "provision_course";

/** Every operation that replays the whole course provisioning pipeline. */
export const PROVISION_OPERATIONS: readonly string[] = [
  ...Object.values(PipelineStep),
  PROVISION_COURSE_OPERATION,
];

/** Bespoke student-membership replay handlers, retried through the roster helpers. */
export const ADD_MEMBER_OPERATION = "add_member";
export const REMOVE_MEMBER_OPERATION = "remove_member";

/** Membership operations the roster sweep supersedes once it converges. */
export const MEMBERSHIP_OPERATIONS = [ADD_MEMBER_OPERATION, REMOVE_MEMBER_OPERATION] as const;

/**
 * Every operation with a replay handler. A new dlq.enqueue call site must
 * use an operation from here; course-management side effects keep their
 * retry state on the entity and never enqueue.
 */
export const REPLAYABLE_OPERATIONS: ReadonlySet<string> = new Set([
  ...PROVISION_OPERATIONS,
  ...MEMBERSHIP_OPERATIONS,
]);
