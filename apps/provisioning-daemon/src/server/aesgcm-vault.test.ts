import { describe, expect, it } from "vitest";
import { AesGcmVault } from "./aesgcm-vault.ts";

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("AesGcmVault", () => {
  it("round-trips plaintext through the envelope", async () => {
    const vault = new AesGcmVault(KEY);
    const envelope = await vault.encrypt("secret-token");
    expect(envelope).not.toContain("secret-token");
    expect(await vault.decrypt(envelope)).toBe("secret-token");
  });

  it("writes the v1.nonce.ciphertext.tag envelope", async () => {
    const parts = (await new AesGcmVault(KEY).encrypt("x")).split(".");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe("v1");
    expect(parts.slice(1).every((part) => part.length > 0)).toBe(true);
  });

  it("rejects a tampered ciphertext", async () => {
    const vault = new AesGcmVault(KEY);
    const envelope = await vault.encrypt("secret-token");
    const [version, nonce, ciphertext, tag] = envelope.split(".");
    const flipped = Buffer.from(ciphertext, "base64url");
    flipped[0] ^= 0xff;
    const tampered = [version, nonce, flipped.toString("base64url"), tag].join(".");
    await expect(vault.decrypt(tampered)).rejects.toThrow("authentication");
  });

  it("rejects an envelope encrypted with another key", async () => {
    const envelope = await new AesGcmVault(KEY).encrypt("secret-token");
    const other = new AesGcmVault(Buffer.alloc(32, 9).toString("base64"));
    await expect(other.decrypt(envelope)).rejects.toThrow("authentication");
  });

  it("rejects a malformed envelope", async () => {
    await expect(new AesGcmVault(KEY).decrypt("v1..b.c")).rejects.toThrow("malformed");
    await expect(new AesGcmVault(KEY).decrypt("v2.a.b.c")).rejects.toThrow("malformed");
    await expect(new AesGcmVault(KEY).decrypt("plain")).rejects.toThrow("malformed");
    // Structurally valid parts that fail base64 decoding count as
    // authentication failures, not structural ones.
    await expect(new AesGcmVault(KEY).decrypt("v1.only.two.parts")).rejects.toThrow(
      "authentication",
    );
  });

  it("requires a 32-byte base64 key", () => {
    expect(() => new AesGcmVault(Buffer.alloc(16).toString("base64"))).toThrow("32");
    expect(() => new AesGcmVault("not-base64")).toThrow("32");
  });
});
