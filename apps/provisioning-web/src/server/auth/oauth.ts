import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { purgeExpiredPortalAuth } from "@/server/auth/session";
import { getDatabase } from "@/server/db/client";
import { portalOauthTransactions } from "@/server/db/schema";
import { logger } from "@/server/logger";

export interface CanvasAuthorization {
  state: string;
  url: URL;
}

const TRANSACTION_TTL_MS = 10 * 60 * 1000;

/**
 * Scopes for the shared teacher credential: the portal's reads (teacher
 * profile, course list) plus the daemon's (course detail, enrollments). Both
 * must be covered because the daemon consumes the same token; CANVAS_OAUTH_SCOPE
 * overrides the set.
 */
const DEFAULT_OAUTH_SCOPE = [
  "url:GET|/api/v1/users/:user_id/profile",
  "url:GET|/api/v1/courses",
  "url:GET|/api/v1/courses/:id",
  "url:GET|/api/v1/courses/:course_id/enrollments",
].join(" ");

function stateHash(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

function canvasBaseUrl(): URL {
  const raw = process.env.CANVAS_BASE_URL;
  if (!raw) throw new Error("CANVAS_BASE_URL is required");
  const url = new URL(raw);
  if (
    url.protocol !== "https:" &&
    !(process.env.NODE_ENV !== "production" && url.protocol === "http:")
  )
    throw new Error("CANVAS_BASE_URL must use HTTP or HTTPS");
  return url;
}

/**
 * Canvas rejects the token exchange unless the redirect_uri is byte-identical
 * to the one sent in the authorization request, so both /api/auth/canvas/start
 * and /api/auth/canvas/callback must read this single source of truth.
 */
export function canvasOAuthRedirectUri(): string {
  const redirectUri = process.env.CANVAS_OAUTH_REDIRECT_URI;
  if (!redirectUri) throw new Error("CANVAS_OAUTH_REDIRECT_URI is required");
  return redirectUri;
}

export async function createCanvasAuthorization(
  now = new Date(),
  intendedCourseId: number | null = null,
): Promise<CanvasAuthorization> {
  // OAuth-only deployments have no LTI cleanup timer; piggyback the purge on
  // every login start instead.
  await purgeExpiredPortalAuth(now);
  const clientId = process.env.CANVAS_CLIENT_ID;
  if (!clientId) throw new Error("CANVAS_CLIENT_ID is required");
  const state = randomBytes(32).toString("base64url");
  const redirectUri = canvasOAuthRedirectUri();
  const url = new URL("login/oauth2/auth", `${canvasBaseUrl().href.replace(/\/$/, "")}/`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  const scope = process.env.CANVAS_OAUTH_SCOPE?.trim() || DEFAULT_OAUTH_SCOPE;
  url.searchParams.set("scope", scope);
  await getDatabase()
    .insert(portalOauthTransactions)
    .values({
      id: randomUUID(),
      stateHash: stateHash(state),
      expiresAt: new Date(now.getTime() + TRANSACTION_TTL_MS),
      intendedCourseId,
      createdAt: now,
    });
  logger.info({ intendedCourseId }, "oauth.authorization_created");
  return { state, url };
}

export async function consumeCanvasAuthorization(
  state: string,
  now = new Date(),
): Promise<{ id: string; intendedCourseId: number | null } | null> {
  const rows = await getDatabase()
    .update(portalOauthTransactions)
    .set({ consumedAt: now })
    .where(
      and(
        eq(portalOauthTransactions.stateHash, stateHash(state)),
        isNull(portalOauthTransactions.consumedAt),
        gt(portalOauthTransactions.expiresAt, now),
      ),
    )
    .returning({
      id: portalOauthTransactions.id,
      intendedCourseId: portalOauthTransactions.intendedCourseId,
    });
  const transaction = rows[0];
  if (!transaction) {
    // Classify the rejection so operators can tell an expired attempt from a
    // replayed callback or an unknown state.
    const existing = await getDatabase()
      .select({
        consumedAt: portalOauthTransactions.consumedAt,
        expiresAt: portalOauthTransactions.expiresAt,
      })
      .from(portalOauthTransactions)
      .where(eq(portalOauthTransactions.stateHash, stateHash(state)))
      .limit(1);
    const reason = existing[0] ? (existing[0].consumedAt ? "reused" : "expired") : "unknown";
    logger.warn({ reason }, "oauth.state_rejected");
    return null;
  }
  logger.info(
    { transactionId: transaction.id, intendedCourseId: transaction.intendedCourseId },
    "oauth.state_consumed",
  );
  return transaction;
}
