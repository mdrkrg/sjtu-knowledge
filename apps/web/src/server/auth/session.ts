import type { TokenProvider } from "@sjtu-knowledge/weknora-sdk";
import { and, eq, isNull } from "drizzle-orm";
import type { ApiError } from "@/shared/contracts";
import { getDatabase } from "../db/client";
import { appAuthSessions } from "../db/schema";
import { decryptToken, encryptToken, generateSessionToken, hashSessionToken } from "./crypto";

export const APP_SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1_000;
export const APP_SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1_000;
export const APP_SESSION_COOKIE_PRODUCTION = "__Host-sjtu_session";
export const APP_SESSION_COOKIE_DEVELOPMENT = "sjtu_session";

export type AuthSessionErrorCode = "AUTH_REQUIRED" | "AUTH_EXPIRED" | "CSRF_REJECTED";

const isoTimestamp = (value: string): string => {
  const normalized = value.replace(" ", "T").replace(/\+00$/, "Z");
  return new Date(normalized).toISOString();
};

const authMessages: Record<AuthSessionErrorCode, string> = {
  AUTH_REQUIRED: "Authentication required",
  AUTH_EXPIRED: "Authentication expired",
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
    this.status = code === "CSRF_REJECTED" ? 403 : 401;
  }
}

export interface AppSessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  accessTokenCiphertext: string;
  refreshTokenCiphertext: string;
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

export function sessionCookieAttributes(): string {
  const sameSite = sessionCookieSameSite();
  const secure = sameSite === "None" || process.env.NODE_ENV === "production";
  const partitioned = sameSite === "None" && secure ? "; Partitioned" : "";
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

export function readAppSessionToken(request: Request): string | null {
  const value = parseCookieHeader(request.headers.get("cookie")).get(sessionCookieName());
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

export function appSessionCookie(token: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Invalid app session token");
  return `${sessionCookieName()}=${token}; Path=/; ${sessionCookieAttributes()}`;
}

export function clearAppSessionCookie(): string {
  return `${sessionCookieName()}=; Path=/; ${sessionCookieAttributes()}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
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

async function revokeById(sessionId: string, timestamp: string): Promise<void> {
  await getDatabase()
    .db.update(appAuthSessions)
    .set({ revokedAt: timestamp, accessTokenCiphertext: "", refreshTokenCiphertext: "" })
    .where(and(eq(appAuthSessions.id, sessionId), isNull(appAuthSessions.revokedAt)));
}

export async function resolveAppSession(
  request: Request,
  now = new Date(),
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
    tokenVersion: row.tokenVersion,
    expiresAt: idleExpiresAt,
    absoluteExpiresAt: isoTimestamp(row.absoluteExpiresAt),
  };
}

export async function revokeAppSession(request: Request, now = new Date()): Promise<void> {
  const token = readAppSessionToken(request);
  if (!token) return;
  const row = await getDatabase()
    .db.select({ id: appAuthSessions.id })
    .from(appAuthSessions)
    .where(eq(appAuthSessions.tokenHash, hashSessionToken(token)))
    .then((rows) => rows[0]);
  if (row) await revokeById(row.id, now.toISOString());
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
  return Response.json(body, {
    status: error.status,
    headers: error.status === 401 ? { "Set-Cookie": clearAppSessionCookie() } : undefined,
  });
}
