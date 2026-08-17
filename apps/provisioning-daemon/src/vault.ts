/**
 * Decrypts one AES-GCM credential envelope stored by the portal in the
 * tokens table. The daemon never stores or reads plaintext credentials;
 * they exist only in memory for the duration of a request.
 */
export interface Vault {
  decrypt(envelope: string): Promise<string>;
}
