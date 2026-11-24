import { CanvasApiError } from "@sjtu-knowledge/provisioning-core";
import { and, desc, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import { isCanvasCredentialRejected } from "@/server/canvas/client";
import { logger } from "@/server/logger";
import { getDatabase } from "../db/client";
import { portalOauthTransactions, tokens } from "../db/schema";
import { decryptCredential } from "./credential-vault";
import type { PortalIdentity } from "./session";

export interface CredentialCandidate {
  source: "durable" | "temporary";
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
  transactionId: string | null;
}
export interface CredentialCandidates {
  durable: CredentialCandidate | null;
  temporary: CredentialCandidate | null;
  authorizationTransactionId: string | null;
}

export function usableTemporaryCredential(now: Date) {
  return and(
    isNotNull(portalOauthTransactions.authorizedAt),
    isNotNull(portalOauthTransactions.encryptedAccessToken),
    isNotNull(portalOauthTransactions.encryptedRefreshToken),
    isNull(portalOauthTransactions.completedAt),
    or(
      isNull(portalOauthTransactions.accessTokenExpiresAt),
      gt(portalOauthTransactions.accessTokenExpiresAt, now),
    ),
  );
}

/**
 * Temporary credentials are keyed to the teacher's Canvas identity rather
 * than the login session (iframe and top-level tabs hold separate sessions)
 * and live as long as the access token instead of the transaction TTL.
 */
export async function loadCredentialCandidates(
  identity: PortalIdentity,
  now = new Date(),
): Promise<CredentialCandidates> {
  const db = getDatabase();
  const wiped = await db
    .update(portalOauthTransactions)
    .set({ encryptedAccessToken: null, encryptedRefreshToken: null, completedAt: now })
    .where(
      and(
        lt(portalOauthTransactions.expiresAt, now),
        isNull(portalOauthTransactions.completedAt),
        // Authorized rows keep their tokens past the transaction TTL.
        isNull(portalOauthTransactions.authorizedAt),
      ),
    )
    .returning({ id: portalOauthTransactions.id });
  if (wiped.length > 0) {
    logger.info({ cleared: wiped.length }, "oauth.expired_transactions_cleared");
  }
  const durableRows = await db
    .select()
    .from(tokens)
    .where(eq(tokens.teacherEmail, identity.email))
    .limit(1);
  const temporaryRows = await db
    .select()
    .from(portalOauthTransactions)
    .where(
      and(
        eq(portalOauthTransactions.canvasUserId, identity.canvasUserId),
        eq(portalOauthTransactions.email, identity.email),
        usableTemporaryCredential(now),
      ),
    )
    .orderBy(desc(portalOauthTransactions.authorizedAt))
    .limit(1);
  const durable = durableRows[0];
  const temporary = temporaryRows[0];
  const candidates: CredentialCandidates = {
    durable: durable
      ? {
          source: "durable",
          accessToken: decryptCredential(durable.encryptedAccessToken),
          refreshToken: decryptCredential(durable.encryptedRefreshToken),
          expiresAt: durable.expiresAt,
          transactionId: null,
        }
      : null,
    temporary:
      temporary?.encryptedAccessToken && temporary.encryptedRefreshToken
        ? {
            source: "temporary",
            accessToken: decryptCredential(temporary.encryptedAccessToken),
            refreshToken: decryptCredential(temporary.encryptedRefreshToken),
            expiresAt: temporary.accessTokenExpiresAt,
            transactionId: temporary.id,
          }
        : null,
    authorizationTransactionId: temporary?.id ?? null,
  };
  logger.debug(
    { durable: candidates.durable !== null, temporary: candidates.temporary !== null },
    "credential_candidates_loaded",
  );
  return candidates;
}

export async function selectCanvasCredential<T>(
  candidates: { durable: CredentialCandidate | null; temporary: CredentialCandidate | null },
  use: (accessToken: string) => Promise<T>,
): Promise<{ candidate: CredentialCandidate; value: T }> {
  if (candidates.durable) {
    try {
      return {
        candidate: candidates.durable,
        value: await use(candidates.durable.accessToken),
      };
    } catch (error) {
      if (!isCanvasCredentialRejected(error) || !candidates.temporary) throw error;
    }
  }
  if (!candidates.temporary) {
    throw new CanvasApiError("Canvas request failed with 401", 401);
  }
  return {
    candidate: candidates.temporary,
    value: await use(candidates.temporary.accessToken),
  };
}
