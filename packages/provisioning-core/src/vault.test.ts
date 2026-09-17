import { describe, expect, it } from "vitest";
import { AesGcmVault, decodeVaultKey, decryptEnvelope, encryptEnvelope } from "./vault.js";

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("decodeVaultKey", () => {
  it("requires a 32-byte base64 key", () => {
    expect(decodeVaultKey(KEY)).toHaveLength(32);
    expect(() => decodeVaultKey(Buffer.alloc(16).toString("base64"))).toThrow("32");
    expect(() => decodeVaultKey("not-base64")).toThrow("32");
  });
});

describe("envelope codec", () => {
  it("round-trips plaintext", () => {
    const key = decodeVaultKey(KEY);
    const envelope = encryptEnvelope("secret-token", key);
    expect(envelope).not.toContain("secret-token");
    expect(decryptEnvelope(envelope, key)).toBe("secret-token");
  });

  it("writes the v1.nonce.ciphertext.tag envelope", () => {
    const parts = encryptEnvelope("x", decodeVaultKey(KEY)).split(".");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe("v1");
    expect(parts.slice(1).every((part) => part.length > 0)).toBe(true);
  });

  it("rejects a tampered ciphertext", () => {
    const key = decodeVaultKey(KEY);
    const [version, nonce, ciphertext, tag] = encryptEnvelope("secret-token", key).split(".");
    const flipped = Buffer.from(ciphertext, "base64url");
    flipped[0] ^= 0xff;
    const tampered = [version, nonce, flipped.toString("base64url"), tag].join(".");
    expect(() => decryptEnvelope(tampered, key)).toThrow("authentication");
  });

  it("rejects an envelope encrypted with another key", () => {
    const envelope = encryptEnvelope("secret-token", decodeVaultKey(KEY));
    const other = decodeVaultKey(Buffer.alloc(32, 9).toString("base64"));
    expect(() => decryptEnvelope(envelope, other)).toThrow("authentication");
  });

  it("rejects a malformed envelope", () => {
    const key = decodeVaultKey(KEY);
    expect(() => decryptEnvelope("v1..b.c", key)).toThrow("malformed");
    expect(() => decryptEnvelope("v2.a.b.c", key)).toThrow("malformed");
    expect(() => decryptEnvelope("plain", key)).toThrow("malformed");
    // Structurally valid parts that fail base64 decoding count as
    // authentication failures, not structural ones.
    expect(() => decryptEnvelope("v1.only.two.parts", key)).toThrow("authentication");
  });
});

describe("AesGcmVault", () => {
  it("round-trips plaintext through the envelope", async () => {
    const vault = new AesGcmVault(KEY);
    const envelope = await vault.encrypt("secret-token");
    expect(await vault.decrypt(envelope)).toBe("secret-token");
  });

  it("requires a 32-byte base64 key", () => {
    expect(() => new AesGcmVault(Buffer.alloc(16).toString("base64"))).toThrow("32");
    expect(() => new AesGcmVault("not-base64")).toThrow("32");
  });
});
