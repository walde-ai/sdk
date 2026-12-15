/**
 * Cryptographic primitives required by Cognito SRP mathematics.
 * Implemented by `WebCryptoSrpCrypto` using `globalThis.crypto` so one
 * implementation serves browsers, the local auth server, and Node tooling.
 */
export interface ISrpCrypto {
  sha256(data: Uint8Array): Promise<Uint8Array>;
  hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array>;
  randomBytes(length: number): Uint8Array;
}
