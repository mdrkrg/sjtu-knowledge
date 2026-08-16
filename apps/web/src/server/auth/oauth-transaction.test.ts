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

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:5433/sjtu_knowledge_test";
const encryptionKey = Buffer.alloc(32, 7).toString("base64");

beforeEach(async () => {
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.APP_SESSION_ENCRYPTION_KEY = encryptionKey;
  process.env.NODE_ENV = "test";

  await getDatabase().pool.query("TRUNCATE TABLE app_oauth_transactions RESTART IDENTITY CASCADE");
});

afterEach(async () => {
  await closeDatabase();
  delete process.env.DATABASE_URL;
  delete process.env.APP_SESSION_ENCRYPTION_KEY;
  delete process.env.NODE_ENV;
});

const requestFor = (token: string) =>
  new Request("http://localhost:3000/api/auth/oauth/callback", {
    headers: { cookie: `sjtu_oauth_tx=${token}` },
  });

describe("OAuth transactions", () => {
  it("stores hashes and encrypted nonce, then permits exactly one matching callback", async () => {
    const now = new Date("2026-07-24T00:00:00.000Z");
    const created = await createOAuthTransaction("signed-state", "upstream-nonce", now);
    const result = await getDatabase().pool.query("SELECT * FROM app_oauth_transactions");
    const row = result.rows[0] as Record<string, unknown>;

    expect(row.token_hash).toBe(hashSessionToken(created.token));
    expect(row.state_hash).toBe(hashSessionToken("signed-state"));
    expect(JSON.stringify(row)).not.toContain(created.token);
    expect(JSON.stringify(row)).not.toContain("signed-state");
    expect(JSON.stringify(row)).not.toContain("upstream-nonce");

    await expect(
      consumeOAuthTransaction(requestFor(created.token), "signed-state", now),
    ).resolves.toMatchObject({
      state: "signed-state",
      nonce: "upstream-nonce",
    });

    await expect(
      consumeOAuthTransaction(requestFor(created.token), "signed-state", now),
    ).rejects.toThrowError(new OAuthTransactionError("consumed"));
  });

  it("rejects state mismatch without consuming the transaction", async () => {
    const created = await createOAuthTransaction("signed-state", "upstream-nonce");

    await expect(
      consumeOAuthTransaction(requestFor(created.token), "other-state"),
    ).rejects.toThrowError(new OAuthTransactionError("invalid"));

    await expect(
      consumeOAuthTransaction(requestFor(created.token), "signed-state"),
    ).resolves.toMatchObject({
      nonce: "upstream-nonce",
    });
  });

  it("expires transactions and removes only expired records", async () => {
    const now = new Date("2026-07-24T00:00:00.000Z");
    const expired = await createOAuthTransaction("expired", "nonce", now);
    const active = await createOAuthTransaction("active", "nonce", new Date(now.getTime() + 1));
    const expiry = new Date(now.getTime() + 10 * 60 * 1_000);

    await expect(
      consumeOAuthTransaction(requestFor(expired.token), "expired", expiry),
    ).rejects.toThrowError(new OAuthTransactionError("expired"));

    await expect(cleanupExpiredOAuthTransactions(expiry)).resolves.toBe(1);

    await expect(
      consumeOAuthTransaction(requestFor(expired.token), "expired", expiry),
    ).rejects.toThrowError(new OAuthTransactionError("invalid"));

    await expect(
      consumeOAuthTransaction(requestFor(active.token), "active", expiry),
    ).resolves.toMatchObject({
      nonce: "nonce",
    });
  });

  it("uses a short-lived host-only HttpOnly cookie", async () => {
    const token = (await createOAuthTransaction("state", "nonce")).token;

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
