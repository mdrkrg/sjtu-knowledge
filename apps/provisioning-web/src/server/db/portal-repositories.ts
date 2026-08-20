import { and, asc, desc, eq, ilike, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDatabase, type PortalDatabase } from "./client";
import {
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
        inArray(courseTeachers.status, ["pending", "active", "revoking"]),
      ),
    )
    .orderBy(grants.courseId);
  return Promise.all(
    rows.map(async ({ grant, authorization }) => {
      const latest = await db
        .select({ status: rosterSyncLog.status, runAt: rosterSyncLog.runAt })
        .from(rosterSyncLog)
        .where(eq(rosterSyncLog.courseId, grant.courseId))
        .orderBy(desc(rosterSyncLog.runAt))
        .limit(1);
      return {
        ...grant,
        authorizationStatus: authorization.status,
        lastSyncStatus: latest[0]?.status ?? null,
        lastSyncAt: latest[0]?.runAt ?? null,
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
export interface AuditActor {
  canvasUserId: string;
  email: string;
}

export class PortalAdminRepository {
  constructor(private readonly db: PortalDatabase = getDatabase()) {}

  async listCourses(filter: GrantFilter = {}): Promise<AdminCourseSummary[]> {
    const conditions = [];
    if (filter.status) conditions.push(eq(grants.status, filter.status));
    if (filter.courseId !== undefined) conditions.push(eq(grants.courseId, filter.courseId));
    if (filter.activeSyncTeacherEmail)
      conditions.push(ilike(grants.activeSyncTeacherEmail, `%${filter.activeSyncTeacherEmail}%`));
    if (filter.term) conditions.push(ilike(grants.termName, `%${filter.term}%`));
    const rows = await this.db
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
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(asc(grants.courseId));
    return rows.map(({ grant, activeStudents, leftStudents, activeTeacherCount }) => ({
      ...grant,
      activeStudents,
      leftStudents,
      activeTeacherCount,
    }));
  }

  async detail(courseId: number) {
    const grant = await this.db.select().from(grants).where(eq(grants.courseId, courseId)).limit(1);
    const teachers = await this.db
      .select()
      .from(courseTeachers)
      .where(eq(courseTeachers.courseId, courseId));
    const roster = await this.db
      .select()
      .from(rosterSyncLog)
      .where(eq(rosterSyncLog.courseId, courseId))
      .orderBy(desc(rosterSyncLog.runAt))
      .limit(10);
    const failures = await this.db
      .select({
        id: dlq.id,
        operation: dlq.operation,
        error: dlq.error,
        retries: dlq.retries,
        nextRetryAt: dlq.nextRetryAt,
      })
      .from(dlq)
      .where(eq(dlq.courseId, courseId))
      .orderBy(desc(dlq.createdAt));
    return { grant: grant[0] ?? null, teachers, roster, dlq: failures };
  }

  async retryDlq(id: number, expectedNextRetryAt: Date, now = new Date()): Promise<boolean> {
    const rows = await this.db
      .update(dlq)
      .set({ nextRetryAt: now })
      .where(and(eq(dlq.id, id), eq(dlq.nextRetryAt, expectedNextRetryAt)))
      .returning({ id: dlq.id });
    return rows.length === 1;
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
  ): Promise<void> {
    await this.db.insert(portalAuditEvents).values({
      id: crypto.randomUUID(),
      actorCanvasUserId: actor.canvasUserId,
      actorEmail: actor.email,
      action,
      targetType,
      targetId,
      metadata: {},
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
