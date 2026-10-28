import {
  type AppliedLocalTransition,
  clearedRevokeRetry,
  type GrantStatus,
  type LocalTransitionRequest,
  type PortalGrantCommands,
  PostgresGrantsRepository,
} from "@sjtu-knowledge/provisioning-core";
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

const RETIRED_CONSENT_POLICY_VERSION = "unversioned";

export class PostgresAuthorizationStore implements AuthorizationStore {
  private transactionDb: PortalDatabase | null = null;

  constructor(private readonly db: PortalDatabase = getDatabase()) {}

  private activeDb(): PortalDatabase {
    return this.transactionDb ?? this.db;
  }

  /** Grant transitions are owned by `provisioning-core`; the portal only raises them. */
  private grants(): PortalGrantCommands {
    return new PostgresGrantsRepository(this.activeDb());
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
    const row = rows[0];
    return row ? { ...row, status: row.status as GrantStatus } : null;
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
    await this.grants().insertPending(grant);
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

  async applyLocalTransition(
    courseId: number,
    input: LocalTransitionRequest,
  ): Promise<AppliedLocalTransition | null> {
    return this.grants().applyLocalTransition(courseId, input);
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

  /**
   * The consent policy version is no longer produced by the teacher flow.
   * The column stays until #69 drops it, so new rows carry an explicit marker
   * instead of inventing a version the teacher never accepted.
   */
  async saveConsent(consent: Parameters<AuthorizationStore["saveConsent"]>[0]): Promise<void> {
    await this.activeDb()
      .insert(portalConsents)
      .values({ ...consent, policyVersion: RETIRED_CONSENT_POLICY_VERSION })
      .onConflictDoUpdate({
        target: [portalConsents.teacherEmail, portalConsents.courseId],
        set: {
          authorizedAt: consent.authorizedAt,
          confirmedAt: consent.confirmedAt,
          policyVersion: RETIRED_CONSENT_POLICY_VERSION,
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
