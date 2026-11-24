import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
import { getDatabase, type PortalDatabase } from "@/server/db/client";
import { portalOauthTransactions, portalSessions } from "@/server/db/schema";
import { logger } from "@/server/logger";
import { usableTemporaryCredential } from "./canvas-credential";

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

/**
 * The single email normalization used for every portal identity comparison
 * and persistence path: Canvas `primary_email` and LTI email claims are
 * case-insensitive and may carry surrounding whitespace.
 */
export function normalizePortalEmail(email: string): string {
  return email.trim().toLowerCase();
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Every session token the browser presents. A partitioned (iframe) and an
 * unpartitioned (top-level) cookie can coexist under the same name; callers
 * must treat multiple distinct tokens as an ambiguous identity.
 */
function readCookieValues(request: Request): string[] {
  const header = request.headers.get("cookie");
  if (!header) return [];
  const values: string[] = [];
  for (const entry of header.split(";")) {
    const trimmed = entry.trim();
    if (!trimmed.startsWith(`${COOKIE_NAME}=`)) continue;
    let value: string;
    try {
      value = decodeURIComponent(trimmed.slice(COOKIE_NAME.length + 1));
    } catch {
      // A malformed percent-encoding must read as "no session", not a 500.
      continue;
    }
    if (value && !values.includes(value)) values.push(value);
  }
  return values;
}

export async function createPortalSession(
  identity: NewPortalIdentity,
  now = new Date(),
  db: Pick<PortalDatabase, "insert"> = getDatabase(),
): Promise<CreatedPortalSession> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const id = randomUUID();
  await db.insert(portalSessions).values({
    id,
    tokenHash: tokenHash(token),
    canvasUserId: identity.canvasUserId,
    email: normalizePortalEmail(identity.email),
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

/**
 * Both jars must be cleared when replacing a session: the iframe holds the
 * Partitioned copy, a top-level navigation the unpartitioned one.
 */
export function clearPortalSessionCookies(): string[] {
  return [clearPortalSessionCookie({ partitioned: false }), clearPortalSessionCookie()];
}

export interface EstablishedPortalSession {
  session: CreatedPortalSession;
  cookies: string[];
}

/**
 * Establish the one browser identity: replace every session the request still
 * presents. Keep usable temporary credentials only for the same verified
 * identity, re-bound to the new session so logout still clears them.
 */
export async function establishPortalSession(
  request: Request,
  identity: NewPortalIdentity,
  options: PortalSessionCookieOptions = {},
): Promise<EstablishedPortalSession> {
  const now = new Date();
  const session = await getDatabase().transaction(async (tx) => {
    const created = await createPortalSession(identity, now, tx);
    await retirePresentedSessions(tx, readCookieValues(request), now, {
      id: created.id,
      canvasUserId: identity.canvasUserId,
      email: normalizePortalEmail(identity.email),
    });
    return created;
  });
  return {
    session,
    cookies: [...clearPortalSessionCookies(), portalSessionCookie(session.token, options)],
  };
}

/** Authentication required, self-healing any stale or ambiguous cookie jars. */
export function portalAuthRequiredResponse(): Response {
  const headers = new Headers();
  for (const cookie of clearPortalSessionCookies()) headers.append("Set-Cookie", cookie);
  return Response.json({ error: "AUTH_REQUIRED" }, { status: 401, headers });
}

/**
 * Why a request has no usable portal identity. Callers that must tell a
 * genuinely cookie-less request (the first-party escape hatch) apart from a
 * stale or ambiguous one need this distinction; `resolvePortalSession`
 * collapses every reason into `null`.
 */
export type PortalSessionMissingReason = "no_cookie" | "unknown_token" | "expired" | "ambiguous";

export type PortalSessionOutcome =
  | { status: "resolved"; identity: PortalIdentity }
  | { status: "missing"; reason: PortalSessionMissingReason };

export async function resolvePortalSessionOutcome(
  request: Request,
  now = new Date(),
): Promise<PortalSessionOutcome> {
  const tokens = readCookieValues(request);
  if (tokens.length === 0) {
    logger.debug({ reason: "no_cookie" }, "session_missing");
    return { status: "missing", reason: "no_cookie" };
  }
  if (tokens.length > 1) {
    logger.warn({ count: tokens.length }, "session_ambiguous");
    return { status: "missing", reason: "ambiguous" };
  }
  const [token] = tokens;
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
    return { status: "missing", reason: "unknown_token" };
  }
  if (session.expiresAt <= now) {
    logger.debug({ sessionId: session.id, reason: "expired" }, "session_missing");
    return { status: "missing", reason: "expired" };
  }
  logger.debug({ sessionId: session.id }, "session_resolved");
  return {
    status: "resolved",
    identity: {
      id: session.id,
      canvasUserId: session.canvasUserId,
      email: session.email,
      displayName: session.displayName,
      sisUserId: session.sisUserId ?? null,
    },
  };
}

export async function resolvePortalSession(
  request: Request,
  now = new Date(),
): Promise<PortalIdentity | null> {
  const outcome = await resolvePortalSessionOutcome(request, now);
  return outcome.status === "resolved" ? outcome.identity : null;
}

export async function deletePortalSession(request: Request): Promise<void> {
  const tokens = readCookieValues(request);
  if (tokens.length === 0) return;
  await getDatabase().transaction((tx) => retirePresentedSessions(tx, tokens, new Date()));
}

async function retirePresentedSessions(
  tx: Pick<PortalDatabase, "delete" | "update">,
  tokens: string[],
  now: Date,
  replacement?: Pick<PortalIdentity, "id" | "canvasUserId" | "email">,
): Promise<void> {
  for (const token of tokens) {
    const [session] = await tx
      .delete(portalSessions)
      .where(eq(portalSessions.tokenHash, tokenHash(token)))
      .returning({
        id: portalSessions.id,
        canvasUserId: portalSessions.canvasUserId,
        email: portalSessions.email,
      });
    if (!session) continue;
    const linkedToRetiredSession = eq(portalOauthTransactions.sessionId, session.id);
    if (
      replacement &&
      replacement.canvasUserId === session.canvasUserId &&
      replacement.email === session.email
    ) {
      await tx
        .update(portalOauthTransactions)
        .set({ sessionId: replacement.id })
        .where(
          and(
            linkedToRetiredSession,
            eq(portalOauthTransactions.canvasUserId, replacement.canvasUserId),
            eq(portalOauthTransactions.email, replacement.email),
            usableTemporaryCredential(now),
          ),
        );
    }
    await tx
      .update(portalOauthTransactions)
      .set({ encryptedAccessToken: null, encryptedRefreshToken: null, completedAt: now })
      .where(and(linkedToRetiredSession, isNull(portalOauthTransactions.completedAt)));
  }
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
