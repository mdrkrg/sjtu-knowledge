import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const CIPHER_VERSION = "v1";
const CIPHER_AAD = Buffer.from("sjtu-knowledge/app-auth-token/v1", "utf8");
const TOKEN_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export function requireSessionEncryptionKey(encoded: string | undefined): string {
  if (!encoded || !BASE64_PATTERN.test(encoded))
    throw new Error("APP_SESSION_ENCRYPTION_KEY must be a 32-byte base64 value");
  const key = Buffer.from(encoded, "base64");
  const canonicalInput = encoded.replace(/=+$/, "");
  const canonicalKey = key.toString("base64").replace(/=+$/, "");
  if (key.byteLength !== 32 || canonicalInput !== canonicalKey)
    throw new Error("APP_SESSION_ENCRYPTION_KEY must be a 32-byte base64 value");
  return encoded;
}

function encryptionKey(): Buffer {
  return Buffer.from(requireSessionEncryptionKey(process.env.APP_SESSION_ENCRYPTION_KEY), "base64");
}

export function generateSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function encryptToken(plaintext: string): string {
  if (!plaintext) throw new Error("Cannot encrypt an empty token");
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(CIPHER_AAD);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    CIPHER_VERSION,
    nonce.toString("base64url"),
    ciphertext.toString("base64url"),
    tag.toString("base64url"),
  ].join(".");
}

export function decryptToken(envelope: string): string {
  const parts = envelope.split(".");
  if (
    parts.length !== 4 ||
    parts[0] !== CIPHER_VERSION ||
    !parts[1] ||
    !parts[2] ||
    !parts[3] ||
    !BASE64URL_PATTERN.test(parts[1]) ||
    !BASE64URL_PATTERN.test(parts[2]) ||
    !BASE64URL_PATTERN.test(parts[3])
  )
    throw new Error("Invalid encrypted token envelope");
  const nonce = Buffer.from(parts[1], "base64url");
  const ciphertext = Buffer.from(parts[2], "base64url");
  const tag = Buffer.from(parts[3], "base64url");
  if (nonce.byteLength !== NONCE_BYTES || tag.byteLength !== TAG_BYTES || !ciphertext.byteLength)
    throw new Error("Invalid encrypted token envelope");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), nonce, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(CIPHER_AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
