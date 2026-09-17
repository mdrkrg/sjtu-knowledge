import {
  decodeVaultKey,
  decryptEnvelope,
  encryptEnvelope,
} from "@sjtu-knowledge/provisioning-core";

function vaultKey(): Buffer {
  const encoded = process.env.VAULT_ENCRYPTION_KEY ?? process.env.OPS_SESSION_ENCRYPTION_KEY;
  if (!encoded) throw new Error("VAULT_ENCRYPTION_KEY is required");
  return decodeVaultKey(encoded);
}

export function encryptCredential(plaintext: string): string {
  return encryptEnvelope(plaintext, vaultKey());
}

export function decryptCredential(envelope: string): string {
  return decryptEnvelope(envelope, vaultKey());
}
