import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptToken, encryptToken, generateSessionToken, hashSessionToken } from "./crypto";
import { requireCsrf } from "./csrf";
import { AuthSessionError } from "./session";

const encryptionKey = Buffer.alloc(32, 7).toString("base64");

beforeEach(() => {
  process.env.APP_SESSION_ENCRYPTION_KEY = encryptionKey;
});

afterEach(() => {
  delete process.env.APP_SESSION_ENCRYPTION_KEY;
  delete process.env.APP_PUBLIC_ORIGIN;
});

describe("app auth crypto", () => {
  it("creates opaque tokens, deterministic hashes, and authenticated ciphertext", () => {
    const token = generateSessionToken();
    const second = generateSessionToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(token);
    expect(hashSessionToken(token)).toMatch(/^[a-f0-9]{64}$/);

    const ciphertext = encryptToken("upstream-token");
    const secondCiphertext = encryptToken("upstream-token");
    expect(ciphertext).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    expect(secondCiphertext).not.toBe(ciphertext);
    expect(ciphertext).not.toContain("upstream-token");
    expect(decryptToken(ciphertext)).toBe("upstream-token");

    const parts = ciphertext.split(".");
    const tag = parts[3];
    parts[3] = `${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`;
    expect(() => decryptToken(parts.join("."))).toThrow();
  });
});

describe("CSRF origin validation", () => {
  it("allows safe methods and requires an exact configured origin for unsafe methods", () => {
    process.env.APP_PUBLIC_ORIGIN = "http://localhost:3000";
    expect(() =>
      requireCsrf(new Request("http://localhost:3000/api", { method: "GET" })),
    ).not.toThrow();
    expect(() =>
      requireCsrf(
        new Request("http://localhost:3000/api", {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        }),
      ),
    ).not.toThrow();
    expect(() =>
      requireCsrf(
        new Request("http://localhost:3000/api", {
          method: "POST",
          headers: { origin: "http://localhost:3000.evil.test" },
        }),
      ),
    ).toThrowError(new AuthSessionError("CSRF_REJECTED"));
  });
});
