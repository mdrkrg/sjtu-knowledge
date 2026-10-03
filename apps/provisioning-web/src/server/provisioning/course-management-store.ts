import {
  type CourseTeacher,
  type Grant,
  type PortalGrantCommands,
  PostgresGrantsRepository,
} from "@sjtu-knowledge/provisioning-core";
import { and, asc, eq } from "drizzle-orm";
import { getDatabase, type PortalDatabase } from "../db/client";
import { insertPortalAudit } from "../db/portal-audit";
import { courseTeachers, enrollments, grants } from "../db/schema";
import type { CourseManagementActor, CourseManagementStore } from "./course-management";

export class PostgresCourseManagementStore implements CourseManagementStore {
  private transactionDb: PortalDatabase | null = null;

  constructor(private readonly db: PortalDatabase = getDatabase()) {}

  private activeDb(): PortalDatabase {
    return this.transactionDb ?? this.db;
  }

  /** Grant transitions are owned by `provisioning-core`; the portal only raises them. */
  private grants(): PortalGrantCommands {
    return new PostgresGrantsRepository(this.activeDb());
  }

  async transact<T>(work: () => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      this.transactionDb = tx;
      try {
        return await work();
      } finally {
        this.transactionDb = null;
      }
    });
  }

  async getGrantForUpdate(courseId: number): Promise<Grant | null> {
    const rows = await this.activeDb()
      .select()
      .from(grants)
      .where(eq(grants.courseId, courseId))
      .limit(1)
      .for("update");
    const row = rows[0];
    return row ? { ...row, status: row.status as Grant["status"] } : null;
  }

  async listTeachersForUpdate(courseId: number): Promise<CourseTeacher[]> {
    const rows = await this.activeDb()
      .select()
      .from(courseTeachers)
      .where(eq(courseTeachers.courseId, courseId))
      .orderBy(asc(courseTeachers.authorizedAt), asc(courseTeachers.teacherEmail))
      .for("update");
    return rows.map((row) => ({ ...row, status: row.status as CourseTeacher["status"] }));
  }

  async requestPause(
    courseId: number,
    input: { pausedBy: string; reason: string | null; at: Date },
  ): Promise<boolean> {
    return this.grants().requestPause(courseId, input);
  }

  async requestResume(courseId: number, at: Date): Promise<boolean> {
    return this.grants().requestResume(courseId, at);
  }

  async requestSync(courseId: number, at: Date): Promise<boolean> {
    return this.grants().requestSync(courseId, at);
  }

  async applyRevocationDemand(
    courseId: number,
    input: { replacementEmail: string | null; at: Date },
  ): Promise<boolean> {
    return this.grants().applyRevocationDemand(courseId, input);
  }

  async saveTeacher(teacher: CourseTeacher): Promise<void> {
    await this.activeDb()
      .update(courseTeachers)
      .set(teacher)
      .where(
        and(
          eq(courseTeachers.courseId, teacher.courseId),
          eq(courseTeachers.teacherEmail, teacher.teacherEmail),
        ),
      );
  }

  async countActiveStudents(courseId: number): Promise<number> {
    return this.activeDb().$count(
      enrollments,
      and(eq(enrollments.courseId, courseId), eq(enrollments.status, "active")),
    );
  }

  async appendAudit(input: {
    actor: CourseManagementActor;
    action: string;
    courseId: number;
    metadata: Record<string, unknown>;
  }): Promise<void> {
    await insertPortalAudit(this.activeDb(), {
      actorCanvasUserId: input.actor.canvasUserId,
      actorEmail: input.actor.email,
      action: input.action,
      targetType: "course",
      targetId: String(input.courseId),
      metadata: input.metadata,
    });
  }
}
