import { CanvasApiError } from "@sjtu-knowledge/provisioning-core";
import { and, desc, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import { isCanvasCredentialRejected, refreshCanvasCredential } from "@/server/canvas/client";
import { logger } from "@/server/logger";
import { getDatabase } from "../db/client";
import { portalOauthTransactions, tokens } from "../db/schema";
import { decryptCredential, encryptCredential } from "./credential-vault";
import type { PortalIdentity } from "./session";

export interface CredentialCandidate {
  source: "durable" | "temporary";
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
  transactionId: string | null;
}

interface DurableCredentialCandidate extends CredentialCandidate {
  source: "durable";
  /** Each credential write generates new ciphertext; use it as the row version. */
  encryptedAccessToken: string;
}

export interface CredentialCandidates {
  durable: DurableCredentialCandidate | null;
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

async function loadDurableCredential(
  teacherEmail: string,
): Promise<DurableCredentialCandidate | null> {
  const [row] = await getDatabase()
    .select()
    .from(tokens)
    .where(eq(tokens.teacherEmail, teacherEmail))
    .limit(1);
  return row
    ? {
        source: "durable",
        encryptedAccessToken: row.encryptedAccessToken,
        accessToken: decryptCredential(row.encryptedAccessToken),
        refreshToken: decryptCredential(row.encryptedRefreshToken),
        expiresAt: row.expiresAt,
        transactionId: null,
      }
    : null;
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
  const durable = await loadDurableCredential(identity.email);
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
  const temporary = temporaryRows[0];
  const candidates: CredentialCandidates = {
    durable,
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
  { durable, temporary }: Pick<CredentialCandidates, "durable" | "temporary">,
  teacherEmail: string,
  use: (accessToken: string) => Promise<T>,
): Promise<{ candidate: CredentialCandidate; value: T }> {
  let canRefresh = true;
  while (durable) {
    try {
      return { candidate: durable, value: await use(durable.accessToken) };
    } catch (error) {
      if (!isCanvasCredentialRejected(error)) throw error;
      // Refresh can renew an expired token, but cannot fix missing scopes.
      if (canRefresh && error instanceof CanvasApiError && error.status === 401) {
        canRefresh = false;
        durable = await refreshDurableCredential(teacherEmail, durable);
        if (durable) continue;
      }
      if (!temporary) throw error;
      break;
    }
  }
  if (!temporary) throw new CanvasApiError("No Canvas credential available", 401);
  return { candidate: temporary, value: await use(temporary.accessToken) };
}

async function refreshDurableCredential(
  teacherEmail: string,
  candidate: DurableCredentialCandidate,
): Promise<DurableCredentialCandidate | null> {
  const refreshed = await refreshCanvasCredential(candidate.refreshToken).catch(
    (error: unknown) => {
      if (
        !(error instanceof CanvasApiError) ||
        error.status !== 400 ||
        error.oauthCode !== "invalid_grant"
      ) {
        throw error;
      }
      logger.warn({ err: error }, "oauth.credential_refresh_failed");
      return null;
    },
  );
  if (!refreshed) return null;

  // Do not overwrite a newer authorization or recreate a row removed by retention.
  const encryptedAccessToken = encryptCredential(refreshed.accessToken);
  const [updated] = await getDatabase()
    .update(tokens)
    .set({
      encryptedAccessToken,
      encryptedRefreshToken: encryptCredential(refreshed.refreshToken),
      expiresAt: refreshed.expiresAt,
      lastRefreshedAt: new Date(),
    })
    .where(
      and(
        eq(tokens.teacherEmail, teacherEmail),
        eq(tokens.encryptedAccessToken, candidate.encryptedAccessToken),
      ),
    )
    .returning({ teacherEmail: tokens.teacherEmail });
  if (!updated) return loadDurableCredential(teacherEmail);

  logger.info(
    { expiresAt: refreshed.expiresAt?.toISOString() ?? null },
    "oauth.credential_refreshed",
  );
  return { ...candidate, ...refreshed, encryptedAccessToken };
}
