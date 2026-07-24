import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, getDatabase } from "../db/client";
import { hashSessionToken } from "./crypto";
import {
  cleanupExpiredOAuthTransactions,
  clearOAuthTransactionCookie,
  consumeOAuthTransaction,
  createOAuthTransaction,
  OAuthTransactionError,
  oauthTransactionCookie,
} from "./oauth-transaction";

let databasePath = "";
const encryptionKey = Buffer.alloc(32, 7).toString("base64");

beforeEach(() => {
  databasePath = `/tmp/sjtu-oauth-${crypto.randomUUID()}.db`;
  process.env.DATABASE_PATH = databasePath;
  process.env.APP_SESSION_ENCRYPTION_KEY = encryptionKey;
  process.env.NODE_ENV = "test";
  getDatabase().sqlite.exec(`
    CREATE TABLE app_oauth_transactions (
      id text PRIMARY KEY,
      token_hash text NOT NULL UNIQUE,
      state_hash text NOT NULL,
      nonce_ciphertext text NOT NULL,
      created_at text NOT NULL,
      expires_at text NOT NULL,
      consumed_at text
    );
    CREATE INDEX ix_app_oauth_transactions_expires_at ON app_oauth_transactions(expires_at);
  `);
});

afterEach(() => {
  closeDatabase();
  rmSync(databasePath, { force: true });
  delete process.env.DATABASE_PATH;
  delete process.env.APP_SESSION_ENCRYPTION_KEY;
  delete process.env.NODE_ENV;
});

const requestFor = (token: string) =>
  new Request("http://localhost:3000/api/auth/oauth/callback", {
    headers: { cookie: `sjtu_oauth_tx=${token}` },
  });

describe("OAuth transactions", () => {
  it("stores hashes and encrypted nonce, then permits exactly one matching callback", () => {
    const now = new Date("2026-07-24T00:00:00.000Z");
    const created = createOAuthTransaction("signed-state", "upstream-nonce", now);
    const row = getDatabase()
      .sqlite.prepare("SELECT * FROM app_oauth_transactions")
      .get() as Record<string, string | null>;

    expect(row.token_hash).toBe(hashSessionToken(created.token));
    expect(row.state_hash).toBe(hashSessionToken("signed-state"));
    expect(JSON.stringify(row)).not.toContain(created.token);
    expect(JSON.stringify(row)).not.toContain("signed-state");
    expect(JSON.stringify(row)).not.toContain("upstream-nonce");

    expect(consumeOAuthTransaction(requestFor(created.token), "signed-state", now)).toMatchObject({
      state: "signed-state",
      nonce: "upstream-nonce",
    });
    expect(() =>
      consumeOAuthTransaction(requestFor(created.token), "signed-state", now),
    ).toThrowError(new OAuthTransactionError("consumed"));
  });

  it("rejects state mismatch without consuming the transaction", () => {
    const created = createOAuthTransaction("signed-state", "upstream-nonce");
    expect(() => consumeOAuthTransaction(requestFor(created.token), "other-state")).toThrowError(
      new OAuthTransactionError("invalid"),
    );
    expect(consumeOAuthTransaction(requestFor(created.token), "signed-state")).toMatchObject({
      nonce: "upstream-nonce",
    });
  });

  it("expires transactions and removes only expired records", () => {
    const now = new Date("2026-07-24T00:00:00.000Z");
    const expired = createOAuthTransaction("expired", "nonce", now);
    const active = createOAuthTransaction("active", "nonce", new Date(now.getTime() + 1));
    const expiry = new Date(now.getTime() + 10 * 60 * 1_000);

    expect(() =>
      consumeOAuthTransaction(requestFor(expired.token), "expired", expiry),
    ).toThrowError(new OAuthTransactionError("expired"));
    expect(cleanupExpiredOAuthTransactions(expiry)).toBe(1);
    expect(() =>
      consumeOAuthTransaction(requestFor(expired.token), "expired", expiry),
    ).toThrowError(new OAuthTransactionError("invalid"));
    expect(consumeOAuthTransaction(requestFor(active.token), "active", expiry)).toMatchObject({
      nonce: "nonce",
    });
  });

  it("uses a short-lived host-only HttpOnly cookie", () => {
    const token = createOAuthTransaction("state", "nonce").token;
    expect(oauthTransactionCookie(token)).toBe(
      `sjtu_oauth_tx=${token}; Path=/; Max-Age=600; HttpOnly; SameSite=Lax`,
    );
    expect(clearOAuthTransactionCookie()).toContain("Max-Age=0");
    process.env.NODE_ENV = "production";
    expect(oauthTransactionCookie(token)).toBe(
      `__Host-sjtu_oauth_tx=${token}; Path=/; Max-Age=600; HttpOnly; SameSite=Lax; Secure`,
    );
  });
});
