import { and, desc, eq, gt, isNotNull, isNull, lt } from "drizzle-orm";
import { CanvasRequestError } from "../canvas/client";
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

export async function loadCredentialCandidates(
  identity: PortalIdentity,
  now = new Date(),
): Promise<CredentialCandidates> {
  const db = getDatabase();
  await db
    .update(portalOauthTransactions)
    .set({ encryptedAccessToken: null, encryptedRefreshToken: null, completedAt: now })
    .where(
      and(lt(portalOauthTransactions.expiresAt, now), isNull(portalOauthTransactions.completedAt)),
    );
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
        eq(portalOauthTransactions.sessionId, identity.id),
        eq(portalOauthTransactions.canvasUserId, identity.canvasUserId),
        eq(portalOauthTransactions.email, identity.email),
        gt(portalOauthTransactions.expiresAt, now),
        isNotNull(portalOauthTransactions.authorizedAt),
        isNotNull(portalOauthTransactions.encryptedAccessToken),
        isNotNull(portalOauthTransactions.encryptedRefreshToken),
        isNull(portalOauthTransactions.completedAt),
      ),
    )
    .orderBy(desc(portalOauthTransactions.authorizedAt))
    .limit(1);
  const durable = durableRows[0];
  const temporary = temporaryRows[0];
  return {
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
      if (!(error instanceof CanvasRequestError) || error.status !== 401 || !candidates.temporary)
        throw error;
    }
  }
  if (!candidates.temporary) throw new CanvasRequestError(401);
  return {
    candidate: candidates.temporary,
    value: await use(candidates.temporary.accessToken),
  };
}
