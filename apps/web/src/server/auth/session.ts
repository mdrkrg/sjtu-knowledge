import type { TokenProvider } from "@sjtu-knowledge/weknora-sdk";
import { and, eq, isNull } from "drizzle-orm";
import type { ApiError, AuthMethod } from "@/shared/contracts";
import { getDatabase } from "../db/client";
import { appAuthSessions } from "../db/schema";
import { decryptToken, encryptToken, generateSessionToken, hashSessionToken } from "./crypto";

export const APP_SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1_000;
export const APP_SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1_000;
export const APP_SESSION_COOKIE_PRODUCTION = "__Host-sjtu_session";
export const APP_SESSION_COOKIE_DEVELOPMENT = "sjtu_session";

export type AuthSessionErrorCode =
  | "AUTH_REQUIRED"
  | "AUTH_EXPIRED"
  | "AUTH_SESSION_REPLACED"
  | "CSRF_REJECTED";

const isoTimestamp = (value: string): string => {
  const normalized = value.replace(" ", "T").replace(/\+00$/, "Z");
  return new Date(normalized).toISOString();
};

const authMessages: Record<AuthSessionErrorCode, string> = {
  AUTH_REQUIRED: "Authentication required",
  AUTH_EXPIRED: "Authentication expired",
  AUTH_SESSION_REPLACED: "Page session replaced",
  CSRF_REJECTED: "Request origin rejected",
};

export class AuthSessionError extends Error {
  readonly status: 401 | 403;

  constructor(
    readonly code: AuthSessionErrorCode,
    message = authMessages[code],
  ) {
    super(message);
    this.name = "AuthSessionError";
    this.status = code === "CSRF_REJECTED" || code === "AUTH_SESSION_REPLACED" ? 403 : 401;
  }
}

export interface AppSessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  accessTokenCiphertext: string;
  refreshTokenCiphertext: string;
  authMethod: AuthMethod;
  tokenVersion: number;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  refreshLeaseUntil: string | null;
  revokedAt: string | null;
}

export interface CreateAppSessionInput {
  userId: string;
  accessToken: string;
  refreshToken: string;
  authMethod: AuthMethod;
}

export interface CreatedAppSession {
  token: string;
  session: AppSessionRecord;
}

export interface ResolvedAppSession {
  sessionId: string;
  userId: string;
  accessToken: string;
  refreshToken: string;
  authMethod: AuthMethod;
  tokenVersion: number;
  expiresAt: string;
  absoluteExpiresAt: string;
}

function sessionCookieName(): string {
  return process.env.NODE_ENV === "production"
    ? APP_SESSION_COOKIE_PRODUCTION
    : APP_SESSION_COOKIE_DEVELOPMENT;
}

const SESSION_COOKIE_SAMESITE_VALUES = new Set(["Lax", "None", "Strict"]);

function sessionCookieSameSite(): string {
  const override = process.env.SESSION_COOKIE_SAMESITE;
  if (override && SESSION_COOKIE_SAMESITE_VALUES.has(override)) return override;
  return process.env.NODE_ENV === "production" ? "None" : "Lax";
}

export interface AppSessionCookieOptions {
  /**
   * Partitioned (CHIPS) cookies serve the Canvas iframe. Pass false to
   * address the unpartitioned jar, which entry points must clear alongside
   * the partitioned one when replacing a session.
   */
  partitioned?: boolean;
}

export function sessionCookieAttributes(options: AppSessionCookieOptions = {}): string {
  const sameSite = sessionCookieSameSite();
  const secure = sameSite === "None" || process.env.NODE_ENV === "production";
  const partitioned =
    sameSite === "None" && secure && (options.partitioned ?? true) ? "; Partitioned" : "";
  return `HttpOnly; SameSite=${sameSite}${secure ? "; Secure" : ""}${partitioned}`;
}

export function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name && !cookies.has(name)) cookies.set(name, value);
  }
  return cookies;
}

export function readAppSessionTokens(request: Request): string[] {
  const header = request.headers.get("cookie");
  if (!header) return [];
  const name = sessionCookieName();
  const tokens: string[] = [];
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    if (/^[A-Za-z0-9_-]{43}$/.test(value) && !tokens.includes(value)) tokens.push(value);
  }
  return tokens;
}

/**
 * A single unambiguous session token. A partitioned and an unpartitioned
 * cookie can coexist under the same name; picking one arbitrarily risks
 * adopting another identity, so more than one distinct token signs the
 * request out instead.
 */
export function readAppSessionToken(request: Request): string | null {
  const tokens = readAppSessionTokens(request);
  return tokens.length === 1 ? tokens[0] : null;
}

export function appSessionCookie(token: string, options: AppSessionCookieOptions = {}): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Invalid app session token");
  return `${sessionCookieName()}=${token}; Path=/; ${sessionCookieAttributes(options)}`;
}

export function clearAppSessionCookie(options: AppSessionCookieOptions = {}): string {
  return `${sessionCookieName()}=; Path=/; ${sessionCookieAttributes(options)}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/** Both jars: the Canvas iframe copy and any top-level unpartitioned copy. */
export function clearAppSessionCookies(): string[] {
  return [clearAppSessionCookie({ partitioned: false }), clearAppSessionCookie()];
}

export async function createAppSession(
  input: CreateAppSessionInput,
  now = new Date(),
): Promise<CreatedAppSession> {
  if (!input.userId || !input.accessToken || !input.refreshToken)
    throw new Error("Invalid app session input");
  const token = generateSessionToken();
  const createdAt = now.toISOString();
  const absoluteExpiresAt = new Date(now.getTime() + APP_SESSION_ABSOLUTE_MS).toISOString();
  const idleExpiresAt = new Date(
    Math.min(now.getTime() + APP_SESSION_IDLE_MS, Date.parse(absoluteExpiresAt)),
  ).toISOString();
  const session: AppSessionRecord = {
    id: crypto.randomUUID(),
    tokenHash: hashSessionToken(token),
    userId: input.userId,
    accessTokenCiphertext: encryptToken(input.accessToken),
    refreshTokenCiphertext: encryptToken(input.refreshToken),
    authMethod: input.authMethod,
    tokenVersion: 1,
    createdAt,
    lastSeenAt: createdAt,
    idleExpiresAt,
    absoluteExpiresAt,
    refreshLeaseUntil: null,
    revokedAt: null,
  };
  await getDatabase().db.insert(appAuthSessions).values(session).returning();
  return { token, session };
}

export interface EstablishedAppSession {
  created: CreatedAppSession;
  cookies: string[];
}

/**
 * Replace whatever session the browser currently presents: revoke every
 * presented session, clear both cookie jars, then issue the new cookie.
 */
export async function establishAppSession(
  request: Request,
  input: CreateAppSessionInput,
): Promise<EstablishedAppSession> {
  await revokeAppSessions(request);
  const created = await createAppSession(input);
  return { created, cookies: [...clearAppSessionCookies(), appSessionCookie(created.token)] };
}

async function revokeById(sessionId: string, timestamp: string): Promise<void> {
  await getDatabase()
    .db.update(appAuthSessions)
    .set({ revokedAt: timestamp, accessTokenCiphertext: "", refreshTokenCiphertext: "" })
    .where(and(eq(appAuthSessions.id, sessionId), isNull(appAuthSessions.revokedAt)));
}

export async function resolveAppSession(
  request: Request,
  { now = new Date(), expectedSessionId }: { now?: Date; expectedSessionId?: string } = {},
): Promise<ResolvedAppSession> {
  const token = readAppSessionToken(request);
  if (!token) throw new AuthSessionError("AUTH_REQUIRED");
  const { db } = getDatabase();
  const row = await db
    .select()
    .from(appAuthSessions)
    .where(eq(appAuthSessions.tokenHash, hashSessionToken(token)))
    .then((rows) => rows[0]);
  if (!row || row.revokedAt) throw new AuthSessionError("AUTH_REQUIRED");
  const nowMs = now.getTime();
  if (
    Date.parse(row.idleExpiresAt.replace(" ", "T").replace(/\+00$/, "Z")) <= nowMs ||
    Date.parse(row.absoluteExpiresAt.replace(" ", "T").replace(/\+00$/, "Z")) <= nowMs
  ) {
    await revokeById(row.id, now.toISOString());
    throw new AuthSessionError("AUTH_EXPIRED");
  }
  // Best-effort page pinning, not an authorization boundary: the cookie stays
  // authoritative and callers that expect no page binding are unaffected. It
  // runs before the idle timer below, so a stopped page cannot extend a session
  // it no longer owns.
  if (expectedSessionId && expectedSessionId !== row.id) {
    throw new AuthSessionError("AUTH_SESSION_REPLACED");
  }
  let accessToken: string;
  let refreshToken: string;
  try {
    accessToken = decryptToken(row.accessTokenCiphertext);
    refreshToken = decryptToken(row.refreshTokenCiphertext);
  } catch {
    await revokeById(row.id, now.toISOString());
    throw new AuthSessionError("AUTH_REQUIRED");
  }
  const idleExpiresAt = new Date(
    Math.min(
      nowMs + APP_SESSION_IDLE_MS,
      Date.parse(row.absoluteExpiresAt.replace(" ", "T").replace(/\+00$/, "Z")),
    ),
  ).toISOString();
  const timestamp = now.toISOString();
  await db
    .update(appAuthSessions)
    .set({ lastSeenAt: timestamp, idleExpiresAt })
    .where(and(eq(appAuthSessions.id, row.id), isNull(appAuthSessions.revokedAt)));
  return {
    sessionId: row.id,
    userId: row.userId,
    accessToken,
    refreshToken,
    authMethod: row.authMethod,
    tokenVersion: row.tokenVersion,
    expiresAt: idleExpiresAt,
    absoluteExpiresAt: isoTimestamp(row.absoluteExpiresAt),
  };
}

export async function revokeAppSessions(request: Request, now = new Date()): Promise<void> {
  const tokens = readAppSessionTokens(request);
  if (tokens.length === 0) return;
  const database = getDatabase();
  const timestamp = now.toISOString();
  for (const token of tokens) {
    const row = await database.db
      .select({ id: appAuthSessions.id })
      .from(appAuthSessions)
      .where(eq(appAuthSessions.tokenHash, hashSessionToken(token)))
      .then((rows) => rows[0]);
    if (row) await revokeById(row.id, timestamp);
  }
}

export class AppSessionTokenProvider implements TokenProvider {
  private accessToken: string | null;
  private refreshToken: string | null;
  private tokenVersion: number;

  constructor(private readonly session: ResolvedAppSession) {
    this.accessToken = session.accessToken;
    this.refreshToken = session.refreshToken;
    this.tokenVersion = session.tokenVersion;
  }

  async getAccessToken(): Promise<string | null> {
    return this.accessToken;
  }

  async getRefreshToken(): Promise<string | null> {
    return this.refreshToken;
  }

  async setTokens(accessToken: string, refreshToken: string): Promise<void> {
    if (!accessToken || !refreshToken) throw new AuthSessionError("AUTH_EXPIRED");
    const database = getDatabase();
    const nextVersion = this.tokenVersion + 1;
    const result = await database.db
      .update(appAuthSessions)
      .set({
        accessTokenCiphertext: encryptToken(accessToken),
        refreshTokenCiphertext: encryptToken(refreshToken),
        tokenVersion: nextVersion,
      })
      .where(
        and(
          eq(appAuthSessions.id, this.session.sessionId),
          eq(appAuthSessions.tokenVersion, this.tokenVersion),
          isNull(appAuthSessions.revokedAt),
        ),
      )
      .returning();
    if (result.length !== 1) {
      const current = await database.db
        .select()
        .from(appAuthSessions)
        .where(eq(appAuthSessions.id, this.session.sessionId))
        .then((rows) => rows[0]);
      if (!current || current.revokedAt || current.tokenVersion <= this.tokenVersion)
        throw new AuthSessionError("AUTH_EXPIRED");
      try {
        this.accessToken = decryptToken(current.accessTokenCiphertext);
        this.refreshToken = decryptToken(current.refreshTokenCiphertext);
        this.tokenVersion = current.tokenVersion;
      } catch {
        throw new AuthSessionError("AUTH_EXPIRED");
      }
      return;
    }
    this.tokenVersion = nextVersion;
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
  }

  async clear(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
    await revokeById(this.session.sessionId, new Date().toISOString());
  }
}

export function authErrorResponse(error: unknown): Response | undefined {
  if (!(error instanceof AuthSessionError)) return undefined;
  const body: ApiError = {
    success: false,
    error: {
      code: error.code,
      message: error.message,
      retryable: false,
    },
  };
  const headers = new Headers();
  if (error.status === 401) {
    for (const cookie of clearAppSessionCookies()) headers.append("Set-Cookie", cookie);
  }
  return Response.json(body, { status: error.status, headers });
}
