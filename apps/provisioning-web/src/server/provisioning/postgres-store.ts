import { clearedRevokeRetry } from "@sjtu-knowledge/provisioning-core";
import { and, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { encryptCredential } from "@/server/auth/credential-vault";
import type { PortalDatabase } from "@/server/db/client";
import { getDatabase } from "@/server/db/client";
import { insertPortalAudit } from "@/server/db/portal-audit";
import {
  courseTeachers,
  grants,
  portalConsents,
  portalOauthTransactions,
  tokens,
} from "@/server/db/schema";
import type {
  AuthorizationPortalIdentity,
  AuthorizationStore,
  CanvasCredential,
  ExistingGrant,
} from "./authorize";

export class PostgresAuthorizationStore implements AuthorizationStore {
  private transactionDb: PortalDatabase | null = null;

  constructor(private readonly db: PortalDatabase = getDatabase()) {}

  private activeDb(): PortalDatabase {
    return this.transactionDb ?? this.db;
  }

  async transact(work: () => Promise<void>): Promise<void> {
    await this.db.transaction(async (tx) => {
      this.transactionDb = tx;
      try {
        await work();
      } finally {
        this.transactionDb = null;
      }
    });
  }

  async getGrantForUpdate(courseId: number): Promise<ExistingGrant | null> {
    const rows = await this.activeDb()
      .select({
        courseId: grants.courseId,
        activeSyncTeacherEmail: grants.activeSyncTeacherEmail,
        status: grants.status,
      })
      .from(grants)
      .where(eq(grants.courseId, courseId))
      .limit(1)
      .for("update");
    return rows[0] ?? null;
  }

  async saveToken(email: string, credential: CanvasCredential): Promise<void> {
    await this.activeDb()
      .insert(tokens)
      .values({
        teacherEmail: email,
        encryptedAccessToken: encryptCredential(credential.accessToken),
        encryptedRefreshToken: encryptCredential(credential.refreshToken),
        expiresAt: credential.expiresAt,
        lastRefreshedAt: null,
      })
      .onConflictDoUpdate({
        target: tokens.teacherEmail,
        set: {
          encryptedAccessToken: encryptCredential(credential.accessToken),
          encryptedRefreshToken: encryptCredential(credential.refreshToken),
          expiresAt: credential.expiresAt,
          lastRefreshedAt: null,
        },
      });
  }

  async insertGrant(grant: Parameters<AuthorizationStore["insertGrant"]>[0]): Promise<void> {
    await this.activeDb()
      .insert(grants)
      .values({
        ...grant,
        syncPausedAt: null,
        syncPauseAppliedAt: null,
        syncPausedBy: null,
        syncPauseReason: null,
        syncRequestedAt: null,
      });
  }

  async addCourseTeacher(
    teacher: Parameters<AuthorizationStore["addCourseTeacher"]>[0],
  ): Promise<void> {
    await this.activeDb()
      .insert(courseTeachers)
      .values(teacher)
      .onConflictDoUpdate({
        target: [courseTeachers.courseId, courseTeachers.teacherEmail],
        set: {
          // A previously revoked (or exhausted) authorization is a closed
          // cycle; re-authorizing the same retained course opens a new one.
          status: "pending",
          authorizedAt: teacher.authorizedAt,
          revokedAt: null,
          ...clearedRevokeRetry(),
          updatedAt: new Date(),
        },
        setWhere: inArray(courseTeachers.status, ["revoked", "revoke_failed"]),
      });
  }

  async restorePrimary(courseId: number, teacherEmail: string): Promise<boolean> {
    const rows = await this.activeDb()
      .update(grants)
      .set({ status: "active", lastSyncError: null, updatedAt: new Date() })
      .where(
        and(
          eq(grants.courseId, courseId),
          eq(grants.activeSyncTeacherEmail, teacherEmail),
          eq(grants.status, "reauthorize"),
        ),
      )
      .returning({ courseId: grants.courseId });
    return rows.length === 1;
  }

  /**
   * Runs on the authorization transaction handle, so the portal keeps its own
   * copy of `GrantsRepository`'s null-only, primary-email guarded write.
   */
  async setActiveSyncTeacherSisUserId(
    courseId: number,
    teacherEmail: string,
    sisUserId: string,
  ): Promise<boolean> {
    const rows = await this.activeDb()
      .update(grants)
      .set({ activeSyncTeacherSisUserId: sisUserId, updatedAt: new Date() })
      .where(
        and(
          eq(grants.courseId, courseId),
          eq(grants.activeSyncTeacherEmail, teacherEmail),
          isNull(grants.activeSyncTeacherSisUserId),
        ),
      )
      .returning({ courseId: grants.courseId });
    return rows.length === 1;
  }

  async resetFailedProvisioning(courseId: number, teacherEmail: string): Promise<void> {
    await this.activeDb()
      .update(grants)
      .set({ status: "pending", lastSyncError: null, updatedAt: new Date() })
      .where(
        and(
          eq(grants.courseId, courseId),
          eq(grants.activeSyncTeacherEmail, teacherEmail),
          eq(grants.status, "error"),
        ),
      );
  }

  async appendAudit(input: Parameters<AuthorizationStore["appendAudit"]>[0]): Promise<void> {
    await insertPortalAudit(this.activeDb(), {
      actorCanvasUserId: input.actor.canvasUserId,
      actorEmail: input.actor.email,
      action: input.action,
      targetType: "course",
      targetId: String(input.courseId),
      metadata: input.metadata,
    });
  }

  async saveConsent(consent: Parameters<AuthorizationStore["saveConsent"]>[0]): Promise<void> {
    await this.activeDb()
      .insert(portalConsents)
      .values(consent)
      .onConflictDoUpdate({
        target: [portalConsents.teacherEmail, portalConsents.courseId],
        set: {
          authorizedAt: consent.authorizedAt,
          confirmedAt: consent.confirmedAt,
          policyVersion: consent.policyVersion,
        },
      });
  }

  /**
   * Consumes the temporary credential into the durable vault, matched by
   * Canvas identity: login and confirmation may run under different sessions.
   */
  async completeAuthorizationSession(
    transactionId: string,
    identity: AuthorizationPortalIdentity,
  ): Promise<boolean> {
    const rows = await this.activeDb()
      .update(portalOauthTransactions)
      .set({
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        completedAt: new Date(),
      })
      .where(
        and(
          eq(portalOauthTransactions.id, transactionId),
          isNull(portalOauthTransactions.completedAt),
          eq(portalOauthTransactions.canvasUserId, identity.canvasUserId),
          eq(portalOauthTransactions.email, identity.email),
          or(
            isNull(portalOauthTransactions.accessTokenExpiresAt),
            gt(portalOauthTransactions.accessTokenExpiresAt, new Date()),
          ),
          isNotNull(portalOauthTransactions.encryptedAccessToken),
          isNotNull(portalOauthTransactions.encryptedRefreshToken),
        ),
      )
      .returning({ id: portalOauthTransactions.id });
    return rows.length === 1;
  }
}
