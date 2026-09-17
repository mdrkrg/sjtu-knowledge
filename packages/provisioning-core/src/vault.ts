import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const NONCE_BYTES = 12;

/** Decode and validate the 32-byte base64 vault key. */
export function decodeVaultKey(encoded: string): Buffer {
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) {
    throw new Error("vault key must be 32 base64-encoded bytes");
  }
  return key;
}

/**
 * Encrypt plaintext into the versioned `v1.<nonce>.<ciphertext>.<tag>`
 * envelope with base64url parts. The format is shared by the portal and the
 * daemon so each can read credentials the other wrote.
 */
export function encryptEnvelope(plaintext: string, key: Buffer): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, nonce, ciphertext, cipher.getAuthTag()]
    .map((part) => part.toString("base64url"))
    .join(".");
}

/** Decrypt a `v1` envelope, rejecting malformed or unauthenticated input. */
export function decryptEnvelope(envelope: string, key: Buffer): string {
  const parts = envelope.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION || parts.some((part) => part === "")) {
    throw new Error(`malformed vault envelope: ${envelope}`);
  }
  const [, nonce, ciphertext, tag] = parts;
  try {
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(nonce, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("vault envelope failed authentication");
  }
}

/**
 * AES-256-GCM credential vault backed by a 32-byte base64 key. Plaintext
 * credentials exist only in memory for the duration of a call.
 */
export class AesGcmVault {
  private readonly key: Buffer;

  constructor(key: string) {
    this.key = decodeVaultKey(key);
  }

  async encrypt(plaintext: string): Promise<string> {
    return encryptEnvelope(plaintext, this.key);
  }

  async decrypt(envelope: string): Promise<string> {
    return decryptEnvelope(envelope, this.key);
  }
}
