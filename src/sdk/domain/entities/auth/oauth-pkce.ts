import type { ISrpCrypto } from '@/sdk/domain/ports/out/srp-crypto';

/** Sixty-four unreserved characters (RFC 7636), so `byte & 63` picks one without bias. */
const VERIFIER_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const VERIFIER_LENGTH = 64;
const STATE_BYTES = 32;

export interface PkcePair {
  readonly verifier: string;
  readonly challenge: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The `S256` challenge of a PKCE verifier: the unpadded base64url SHA-256 of
 * its ASCII bytes (RFC 7636 section 4.2).
 */
export async function pkceChallengeOf(crypto: ISrpCrypto, verifier: string): Promise<string> {
  const digest = await crypto.sha256(new TextEncoder().encode(verifier));
  return base64UrlEncode(digest);
}

/** A fresh 64-character PKCE verifier and its `S256` challenge. */
export async function createPkcePair(crypto: ISrpCrypto): Promise<PkcePair> {
  const bytes = crypto.randomBytes(VERIFIER_LENGTH);
  let verifier = '';
  for (const byte of bytes) {
    verifier += VERIFIER_ALPHABET[byte & 63];
  }
  return { verifier, challenge: await pkceChallengeOf(crypto, verifier) };
}

/** A fresh OAuth `state`: 32 random bytes, base64url. */
export function createOAuthState(crypto: ISrpCrypto): string {
  return base64UrlEncode(crypto.randomBytes(STATE_BYTES));
}
