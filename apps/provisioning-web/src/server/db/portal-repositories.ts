import { and, asc, desc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { RosterSnapshotQuery, RosterSnapshotResponse } from "@/shared/roster";
import { getDatabase, type PortalDatabase } from "./client";
import { insertPortalAudit } from "./portal-audit";
import {
  contentSyncLog,
  courseTeachers,
  dlq,
  enrollments,
  grants,
  portalAdminAllowlist,
  portalAuditEvents,
  rosterSyncLog,
} from "./schema";

export async function listTeacherCourses(teacherEmail: string, db: PortalDatabase = getDatabase()) {
  const rows = await db
    .select({ grant: grants, authorization: courseTeachers })
    .from(courseTeachers)
    .innerJoin(grants, eq(grants.courseId, courseTeachers.courseId))
    .where(
      and(
        eq(courseTeachers.teacherEmail, teacherEmail),
        or(
          inArray(courseTeachers.status, ["pending", "active", "revoking", "revoke_failed"]),
          // A purged workspace is gone but rebuildable. Purging resolves every
          // unfinished revocation to `revoked`, so without this clause the
          // deletion would hide the very course the teacher may rebuild — the
          // card would fall back to "not authorized / not created" forever.
          eq(grants.status, "purged"),
        ),
      ),
    )
    .orderBy(grants.courseId);
  return Promise.all(
    rows.map(async ({ grant, authorization }) => {
      const [latestRoster, latestContent] = await Promise.all([
        db
          .select({ status: rosterSyncLog.status, runAt: rosterSyncLog.runAt })
          .from(rosterSyncLog)
          .where(eq(rosterSyncLog.courseId, grant.courseId))
          .orderBy(desc(rosterSyncLog.runAt))
          .limit(1),
        db
          .select({
            status: contentSyncLog.status,
            finishedAt: contentSyncLog.finishedAt,
            observedAt: contentSyncLog.observedAt,
          })
          .from(contentSyncLog)
          .where(eq(contentSyncLog.courseId, grant.courseId))
          .orderBy(desc(contentSyncLog.observedAt))
          .limit(1),
      ]);
      return {
        ...grant,
        authorizationStatus: authorization.status,
        authorizationUpdatedAt: authorization.updatedAt,
        rosterSyncStatus: latestRoster[0]?.status ?? null,
        rosterSyncCompletedAt: latestRoster[0]?.runAt ?? null,
        contentSyncStatus: latestContent[0]?.status ?? null,
        contentSyncCompletedAt: latestContent[0]?.finishedAt ?? null,
      };
    }),
  );
}

const adminEmailSchema = z.string().trim().toLowerCase().email();

export interface GrantFilter {
  status?: string;
  courseId?: number;
  activeSyncTeacherEmail?: string;
  term?: string;
}

export interface AdminCourseSummary {
  courseId: number;
  activeSyncTeacherEmail: string;
  status: string;
  tenantId: string | null;
  kbId: string | null;
  dsId: string | null;
  lastSyncError: string | null;
  termId: string | null;
  termName: string | null;
  activeStudents: number;
  leftStudents: number;
  syncPausedAt: Date | null;
  syncPausedBy: string | null;
  syncPauseReason: string | null;
  syncRequestedAt: Date | null;
  activeTeacherCount: number;
}

/** Page size of the administrator course list; mirrors the roster snapshot. */
export const ADMIN_COURSE_PAGE_SIZE = 25;

export interface AdminCoursePage {
  courses: AdminCourseSummary[];
  page: number;
  pageSize: number;
  total: number;
}
export interface AuditActor {
  canvasUserId: string;
  email: string;
}

export async function hasActiveTeacherAuthorization(
  courseId: number,
  teacherEmail: string,
  db: PortalDatabase = getDatabase(),
): Promise<boolean> {
  const rows = await db
    .select({ courseId: courseTeachers.courseId })
    .from(courseTeachers)
    .where(
      and(
        eq(courseTeachers.courseId, courseId),
        eq(courseTeachers.teacherEmail, teacherEmail.trim().toLowerCase()),
        eq(courseTeachers.status, "active"),
      ),
    )
    .limit(1);
  return rows.length === 1;
}

function rosterMemberConditions(courseId: number, query: RosterSnapshotQuery) {
  const conditions = [eq(enrollments.courseId, courseId), eq(enrollments.status, query.status)];
  const search = query.search.trim();
  if (!search) return conditions;
  const escapedSearch = search.replace(/[\\%_]/g, "\\$&");
  const pattern = `%${escapedSearch}%`;
  const searchCondition = or(
    ilike(enrollments.studentEmail, pattern),
    ilike(enrollments.studentSisUserId, pattern),
  );
  if (searchCondition) conditions.push(searchCondition);
  return conditions;
}

/** Course identity from the provisioning record; null before the first authorization. */
async function readCourseIdentity(db: PortalDatabase, courseId: number) {
  const [course] = await db
    .select({ name: grants.courseName, code: grants.courseCode })
    .from(grants)
    .where(eq(grants.courseId, courseId))
    .limit(1);
  return course ? { name: course.name, code: course.code } : null;
}

function readRosterMembers(db: PortalDatabase, query: RosterSnapshotQuery, conditions: SQL[]) {
  return db
    .select({
      email: enrollments.studentEmail,
      sisId: enrollments.studentSisUserId,
      status: enrollments.status,
    })
    .from(enrollments)
    .where(and(...conditions))
    .orderBy(asc(enrollments.studentSisUserId))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
}

/** Unfiltered status counts plus the filtered total for the current query. */
async function countRosterMembers(db: PortalDatabase, courseId: number, conditions: SQL[]) {
  const [activeCount, leftCount, total] = await Promise.all([
    db.$count(
      enrollments,
      and(eq(enrollments.courseId, courseId), eq(enrollments.status, "active")),
    ),
    db.$count(enrollments, and(eq(enrollments.courseId, courseId), eq(enrollments.status, "left"))),
    db.$count(enrollments, and(...conditions)),
  ]);
  return { activeCount, leftCount, total };
}

/** Latest successful run and latest run of any status, as separate facts. */
async function readLatestRosterSync(db: PortalDatabase, courseId: number) {
  const [success, latest] = await Promise.all([
    db
      .select({ runAt: rosterSyncLog.runAt })
      .from(rosterSyncLog)
      .where(and(eq(rosterSyncLog.courseId, courseId), eq(rosterSyncLog.status, "success")))
      .orderBy(desc(rosterSyncLog.runAt))
      .limit(1),
    db
      .select({ status: rosterSyncLog.status, error: rosterSyncLog.error })
      .from(rosterSyncLog)
      .where(eq(rosterSyncLog.courseId, courseId))
      .orderBy(desc(rosterSyncLog.runAt))
      .limit(1),
  ]);
  return { latestSuccess: success[0], latestRun: latest[0] };
}

export async function readRosterSnapshot(
  courseId: number,
  query: RosterSnapshotQuery,
  db: PortalDatabase = getDatabase(),
): Promise<RosterSnapshotResponse> {
  const conditions = rosterMemberConditions(courseId, query);
  const [course, members, counts, sync] = await Promise.all([
    readCourseIdentity(db, courseId),
    readRosterMembers(db, query, conditions),
    countRosterMembers(db, courseId, conditions),
    readLatestRosterSync(db, courseId),
  ]);
  return {
    courseId,
    course,
    activeCount: counts.activeCount,
    leftCount: counts.leftCount,
    lastSuccessfulSyncAt: sync.latestSuccess?.runAt.toISOString() ?? null,
    latestSyncStatus:
      sync.latestRun?.status === "success" ||
      sync.latestRun?.status === "partial" ||
      sync.latestRun?.status === "failed"
        ? sync.latestRun.status
        : null,
    latestError: ["failed", "partial"].includes(sync.latestRun?.status ?? "")
      ? (sync.latestRun?.error ?? null)
      : null,
    members: members.map((member) => ({
      email: member.email,
      sisId: member.sisId,
      status: member.status === "left" ? "left" : "active",
    })),
    page: query.page,
    pageSize: query.pageSize,
    total: counts.total,
  };
}

export class PortalAdminRepository {
  constructor(private readonly db: PortalDatabase = getDatabase()) {}

  async listCourses(filter: GrantFilter = {}, page = 1): Promise<AdminCoursePage> {
    const conditions = [];
    if (filter.status) conditions.push(eq(grants.status, filter.status));
    if (filter.courseId !== undefined) conditions.push(eq(grants.courseId, filter.courseId));
    if (filter.activeSyncTeacherEmail)
      conditions.push(ilike(grants.activeSyncTeacherEmail, `%${filter.activeSyncTeacherEmail}%`));
    if (filter.term) conditions.push(ilike(grants.termName, `%${filter.term}%`));
    const where = conditions.length ? and(...conditions) : undefined;
    const [rows, total] = await Promise.all([
      this.db
        .select({
          grant: grants,
          activeStudents: this.db.$count(
            enrollments,
            and(eq(enrollments.courseId, grants.courseId), eq(enrollments.status, "active")),
          ),
          leftStudents: this.db.$count(
            enrollments,
            and(eq(enrollments.courseId, grants.courseId), eq(enrollments.status, "left")),
          ),
          activeTeacherCount: this.db.$count(
            courseTeachers,
            and(eq(courseTeachers.courseId, grants.courseId), eq(courseTeachers.status, "active")),
          ),
        })
        .from(grants)
        .where(where)
        .orderBy(asc(grants.courseId))
        .limit(ADMIN_COURSE_PAGE_SIZE)
        .offset((page - 1) * ADMIN_COURSE_PAGE_SIZE),
      this.db.$count(grants, where),
    ]);
    return {
      courses: rows.map(({ grant, activeStudents, leftStudents, activeTeacherCount }) => ({
        ...grant,
        activeStudents,
        leftStudents,
        activeTeacherCount,
      })),
      page,
      pageSize: ADMIN_COURSE_PAGE_SIZE,
      total,
    };
  }

  async detail(courseId: number) {
    const [grant, teachers, roster, content, failures] = await Promise.all([
      this.db.select().from(grants).where(eq(grants.courseId, courseId)).limit(1),
      this.db.select().from(courseTeachers).where(eq(courseTeachers.courseId, courseId)),
      this.db
        .select()
        .from(rosterSyncLog)
        .where(eq(rosterSyncLog.courseId, courseId))
        .orderBy(desc(rosterSyncLog.runAt))
        .limit(10),
      this.db
        .select()
        .from(contentSyncLog)
        .where(eq(contentSyncLog.courseId, courseId))
        .orderBy(desc(contentSyncLog.observedAt))
        .limit(10),
      this.db
        .select({
          id: dlq.id,
          operation: dlq.operation,
          // The sanitized diagnostic the daemon recorded (never the payload,
          // which holds student PII and resource ids): the park markers
          // ("retry cap reached" / "unreplayable") distinguish terminal
          // entries from backoff.
          error: dlq.error,
          retries: dlq.retries,
          nextRetryAt: dlq.nextRetryAt,
          createdAt: dlq.createdAt,
        })
        .from(dlq)
        .where(eq(dlq.courseId, courseId))
        .orderBy(desc(dlq.createdAt))
        .limit(100),
    ]);
    return { grant: grant[0] ?? null, teachers, roster, content, dlq: failures };
  }

  async listAdmins() {
    return this.db
      .select()
      .from(portalAdminAllowlist)
      .where(eq(portalAdminAllowlist.enabled, true))
      .orderBy(asc(portalAdminAllowlist.email));
  }

  async removeAdmin(email: string, actor: AuditActor): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.execute("select pg_advisory_xact_lock(73658241)");
      const admins = await tx
        .select()
        .from(portalAdminAllowlist)
        .where(eq(portalAdminAllowlist.enabled, true));
      if (admins.length <= 1) return false;
      const deleted = await tx
        .update(portalAdminAllowlist)
        .set({ enabled: false, updatedAt: new Date() })
        .where(eq(portalAdminAllowlist.email, email.trim().toLowerCase()))
        .returning({ email: portalAdminAllowlist.email });
      if (deleted.length)
        await tx.insert(portalAuditEvents).values({
          id: crypto.randomUUID(),
          actorCanvasUserId: actor.canvasUserId,
          actorEmail: actor.email,
          action: "admin.remove",
          targetType: "admin",
          targetId: email.trim().toLowerCase(),
          metadata: {},
        });
      return deleted.length === 1;
    });
  }

  async upsertAdmin(email: string, actor: AuditActor): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .insert(portalAdminAllowlist)
        .values({ email: email.trim().toLowerCase(), enabled: true, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: portalAdminAllowlist.email,
          set: { enabled: true, updatedAt: new Date() },
        });
      await tx.insert(portalAuditEvents).values({
        id: crypto.randomUUID(),
        actorCanvasUserId: actor.canvasUserId,
        actorEmail: actor.email,
        action: "admin.add",
        targetType: "admin",
        targetId: email.trim().toLowerCase(),
        metadata: {},
      });
    });
  }

  async audit(
    actor: AuditActor,
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await insertPortalAudit(this.db, {
      actorCanvasUserId: actor.canvasUserId,
      actorEmail: actor.email,
      action,
      targetType,
      targetId,
      metadata,
    });
  }
  async bootstrapAdmins(rawEmails: string | undefined): Promise<void> {
    const emails = (rawEmails ?? "")
      .split(",")
      .filter((email) => email.trim() !== "")
      .map((email) => adminEmailSchema.parse(email));
    for (const email of emails) {
      await this.db
        .insert(portalAdminAllowlist)
        .values({ email, enabled: true, updatedAt: new Date() })
        .onConflictDoNothing({ target: portalAdminAllowlist.email });
    }
  }

  async isAdmin(email: string): Promise<boolean> {
    const rows = await this.db
      .select()
      .from(portalAdminAllowlist)
      .where(
        and(
          eq(portalAdminAllowlist.email, email.trim().toLowerCase()),
          eq(portalAdminAllowlist.enabled, true),
        ),
      )
      .limit(1);
    return rows.length === 1;
  }
}
