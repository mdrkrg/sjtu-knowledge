import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
import { getDatabase } from "@/server/db/client";
import { portalOauthTransactions, portalSessions } from "@/server/db/schema";
import { logger } from "@/server/logger";

const COOKIE_NAME = "provisioning_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OAUTH_TRANSACTION_RETENTION_MS = 24 * 60 * 60 * 1000;

export interface PortalIdentity {
  id: string;
  canvasUserId: string;
  email: string;
  displayName: string;
  /** Canvas SIS user id captured at login time, when Canvas supplied it. */
  sisUserId: string | null;
}

export interface NewPortalIdentity {
  email: string;
  canvasUserId: string;
  displayName: string;
  /** Canvas SIS user id (jAccount) captured at login from either entry path, when present. */
  sisUserId?: string | null;
  /** LTI sub claim (platform-scoped UUID), kept for audit. */
  ltiSub?: string | null;
}

export interface CreatedPortalSession {
  token: string;
  id: string;
  expiresAt: Date;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function readCookie(request: Request): string | null {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const value = cookies.find((entry) => entry.trim().startsWith(`${COOKIE_NAME}=`));
  return value ? decodeURIComponent(value.trim().slice(COOKIE_NAME.length + 1)) : null;
}

export async function createPortalSession(
  identity: NewPortalIdentity,
  now = new Date(),
): Promise<CreatedPortalSession> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const id = randomUUID();
  await getDatabase()
    .insert(portalSessions)
    .values({
      id,
      tokenHash: tokenHash(token),
      canvasUserId: identity.canvasUserId,
      email: normalizeEmail(identity.email),
      displayName: identity.displayName,
      sisUserId: identity.sisUserId ?? null,
      ltiSub: identity.ltiSub ?? null,
      expiresAt,
      createdAt: now,
    });
  logger.info({ sessionId: id }, "session_created");
  return { id, token, expiresAt };
}

const SESSION_COOKIE_SAMESITE_VALUES = new Set(["lax", "none", "strict"]);

/**
 * The portal must be frameable by Canvas, so the production cookie
 * is SameSite=None; Secure; Partitioned (CHIPS). Development keeps Lax for
 * plain HTTP debugging; SESSION_COOKIE_SAMESITE overrides either default
 * (case-insensitively).
 */
function sessionCookieSameSite(): string {
  const override = process.env.SESSION_COOKIE_SAMESITE?.trim().toLowerCase();
  if (override && SESSION_COOKIE_SAMESITE_VALUES.has(override)) {
    return override.charAt(0).toUpperCase() + override.slice(1);
  }
  return process.env.NODE_ENV === "production" ? "None" : "Lax";
}

export interface PortalSessionCookieOptions {
  /**
   * CHIPS partitioning keeps the LTI iframe session alive when the browser
   * blocks third-party cookies. The top-level OAuth callback must store its
   * session unpartitioned: the Canvas-to-portal redirect can attribute the
   * write to the Canvas partition, so the freshly committed portal document
   * never sees the cookie and the login bounces back to Canvas forever.
   */
  partitioned?: boolean;
}

function sessionCookieAttributes(options: PortalSessionCookieOptions): string {
  const sameSite = sessionCookieSameSite();
  const secure = sameSite === "None" || process.env.NODE_ENV === "production";
  const partitioned =
    sameSite === "None" && secure && (options.partitioned ?? true) ? "; Partitioned" : "";
  return `HttpOnly; SameSite=${sameSite}${secure ? "; Secure" : ""}${partitioned}`;
}

export function portalSessionCookie(
  token: string,
  options: PortalSessionCookieOptions = {},
): string {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; ${sessionCookieAttributes(options)}`;
}

export function clearPortalSessionCookie(options: PortalSessionCookieOptions = {}): string {
  return `${COOKIE_NAME}=; Path=/; ${sessionCookieAttributes(options)}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}
export async function resolvePortalSession(
  request: Request,
  now = new Date(),
): Promise<PortalIdentity | null> {
  const token = readCookie(request);
  if (!token) {
    logger.debug({ reason: "no_cookie" }, "session_missing");
    return null;
  }
  const rows = await getDatabase()
    .select({
      id: portalSessions.id,
      canvasUserId: portalSessions.canvasUserId,
      email: portalSessions.email,
      displayName: portalSessions.displayName,
      sisUserId: portalSessions.sisUserId,
      expiresAt: portalSessions.expiresAt,
    })
    .from(portalSessions)
    .where(eq(portalSessions.tokenHash, tokenHash(token)))
    .limit(1);
  const session = rows[0];
  if (!session) {
    logger.debug({ reason: "unknown_token" }, "session_missing");
    return null;
  }
  if (session.expiresAt <= now) {
    logger.debug({ sessionId: session.id, reason: "expired" }, "session_missing");
    return null;
  }
  logger.debug({ sessionId: session.id }, "session_resolved");
  return {
    id: session.id,
    canvasUserId: session.canvasUserId,
    email: session.email,
    displayName: session.displayName,
    sisUserId: session.sisUserId ?? null,
  };
}

export async function deletePortalSession(request: Request): Promise<void> {
  const token = readCookie(request);
  if (!token) return;
  await getDatabase().transaction(async (tx) => {
    const sessions = await tx
      .delete(portalSessions)
      .where(eq(portalSessions.tokenHash, tokenHash(token)))
      .returning({ id: portalSessions.id });
    const session = sessions[0];
    if (!session) return;
    await tx
      .update(portalOauthTransactions)
      .set({ encryptedAccessToken: null, encryptedRefreshToken: null, completedAt: new Date() })
      .where(
        and(
          eq(portalOauthTransactions.sessionId, session.id),
          isNull(portalOauthTransactions.completedAt),
        ),
      );
  });
}

/**
 * Drop rows that can no longer resolve: expired portal sessions and OAuth
 * transactions past a retention grace (kept briefly for audit). LTI entry
 * creates a session per Canvas navigation, so expired rows accumulate fast
 * without this sweep.
 */
export async function purgeExpiredPortalAuth(now = new Date()): Promise<void> {
  const db = getDatabase();
  const sessions = await db
    .delete(portalSessions)
    .where(lt(portalSessions.expiresAt, now))
    .returning({ id: portalSessions.id });
  const transactions = await db
    .delete(portalOauthTransactions)
    .where(
      lt(
        portalOauthTransactions.expiresAt,
        new Date(now.getTime() - OAUTH_TRANSACTION_RETENTION_MS),
      ),
    )
    .returning({ id: portalOauthTransactions.id });
  if (sessions.length > 0 || transactions.length > 0) {
    logger.info(
      { sessions: sessions.length, transactions: transactions.length },
      "auth.purged_expired",
    );
  }
}
