/**
 * Decrypts one AES-GCM credential envelope stored by the portal in the
 * tokens table, and encrypts fresh credentials before the daemon stores
 * them. Plaintext credentials exist only in memory for the duration of a
 * request.
 */
export interface Vault {
  encrypt(plaintext: string): Promise<string>;
  decrypt(envelope: string): Promise<string>;
}
