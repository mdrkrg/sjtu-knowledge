import { timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, lte } from "drizzle-orm";
import { getDatabase } from "../db/client";
import { appOAuthTransactions } from "../db/schema";
import { decryptToken, encryptToken, generateSessionToken, hashSessionToken } from "./crypto";

export const OAUTH_TRANSACTION_TTL_MS = 10 * 60 * 1_000;
export const OAUTH_TRANSACTION_COOKIE_PRODUCTION = "__Host-sjtu_oauth_tx";
export const OAUTH_TRANSACTION_COOKIE_DEVELOPMENT = "sjtu_oauth_tx";

export type OAuthTransactionFailure = "missing" | "invalid" | "expired" | "consumed";

export class OAuthTransactionError extends Error {
  constructor(readonly reason: OAuthTransactionFailure) {
    super(`OAuth transaction ${reason}`);
    this.name = "OAuthTransactionError";
  }
}

export interface OAuthTransaction {
  id: string;
  state: string;
  nonce: string;
}

function oauthTransactionCookieName(): string {
  return process.env.NODE_ENV === "production"
    ? OAUTH_TRANSACTION_COOKIE_PRODUCTION
    : OAUTH_TRANSACTION_COOKIE_DEVELOPMENT;
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return undefined;
}

function equalHash(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  return (
    leftBuffer.byteLength === rightBuffer.byteLength && timingSafeEqual(leftBuffer, rightBuffer)
  );
}

export function oauthTransactionCookie(token: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Invalid OAuth transaction token");
  return `${oauthTransactionCookieName()}=${token}; Path=/; Max-Age=600; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

export function clearOAuthTransactionCookie(): string {
  return `${oauthTransactionCookieName()}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

export async function createOAuthTransaction(
  state: string,
  nonce: string,
  now = new Date(),
): Promise<{ token: string }> {
  if (!state || !nonce) throw new Error("Invalid OAuth transaction input");
  const token = generateSessionToken();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + OAUTH_TRANSACTION_TTL_MS).toISOString();
  await getDatabase()
    .db.insert(appOAuthTransactions)
    .values({
      id: crypto.randomUUID(),
      tokenHash: hashSessionToken(token),
      stateHash: hashSessionToken(state),
      nonceCiphertext: encryptToken(nonce),
      createdAt,
      expiresAt,
      consumedAt: null,
    })
    .returning();
  return { token };
}

export async function consumeOAuthTransaction(
  request: Request,
  state: string,
  now = new Date(),
): Promise<OAuthTransaction> {
  const token = readCookie(request, oauthTransactionCookieName());
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new OAuthTransactionError("missing");
  if (!state) throw new OAuthTransactionError("invalid");

  const database = getDatabase();
  const tokenHash = hashSessionToken(token);
  const row = await database.db
    .select()
    .from(appOAuthTransactions)
    .where(eq(appOAuthTransactions.tokenHash, tokenHash))
    .then((rows) => rows[0]);
  if (!row) throw new OAuthTransactionError("invalid");
  if (row.consumedAt) throw new OAuthTransactionError("consumed");
  if (Date.parse(row.expiresAt) <= now.getTime()) throw new OAuthTransactionError("expired");
  if (!equalHash(row.stateHash, hashSessionToken(state)))
    throw new OAuthTransactionError("invalid");

  const consumedAt = now.toISOString();
  const result = await database.db
    .update(appOAuthTransactions)
    .set({ consumedAt })
    .where(
      and(
        eq(appOAuthTransactions.id, row.id),
        isNull(appOAuthTransactions.consumedAt),
        gt(appOAuthTransactions.expiresAt, consumedAt),
      ),
    )
    .returning();
  if (result.length !== 1) throw new OAuthTransactionError("consumed");

  try {
    return { id: row.id, state, nonce: decryptToken(row.nonceCiphertext) };
  } catch {
    throw new OAuthTransactionError("invalid");
  }
}

export async function cleanupExpiredOAuthTransactions(now = new Date()): Promise<number> {
  const deleted = await getDatabase()
    .db.delete(appOAuthTransactions)
    .where(lte(appOAuthTransactions.expiresAt, now.toISOString()))
    .returning({ id: appOAuthTransactions.id });
  return deleted.length;
}
