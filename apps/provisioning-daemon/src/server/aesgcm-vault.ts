import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Vault } from "../vault.ts";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const NONCE_BYTES = 12;

/**
 * AES-256-GCM credential vault. Envelopes are versioned
 * `v1.<nonce>.<ciphertext>.<tag>` with base64url parts; the key is the
 * configured 32 base64-encoded bytes.
 */
export class AesGcmVault implements Vault {
  private readonly key: Buffer;

  constructor(key: string) {
    const decoded = Buffer.from(key, "base64");
    if (decoded.length !== 32) {
      throw new Error("vault key must be 32 base64-encoded bytes");
    }
    this.key = decoded;
  }

  async encrypt(plaintext: string): Promise<string> {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, nonce);
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return [VERSION, nonce, ciphertext, cipher.getAuthTag()]
      .map((part) => part.toString("base64url"))
      .join(".");
  }

  async decrypt(envelope: string): Promise<string> {
    const parts = envelope.split(".");
    if (parts.length !== 4 || parts[0] !== VERSION || parts.some((part) => part === "")) {
      throw new Error(`malformed vault envelope: ${envelope}`);
    }
    const [, nonce, ciphertext, tag] = parts;
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(nonce, "base64url"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new Error("vault envelope failed authentication");
    }
  }
}
