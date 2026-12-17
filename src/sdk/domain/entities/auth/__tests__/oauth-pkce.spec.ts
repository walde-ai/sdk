import { describe, expect, it } from 'vitest';

import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import { createOAuthState, createPkcePair, pkceChallengeOf } from '../oauth-pkce';
import { safeRedirectPath } from '../safe-redirect-path';

describe('PKCE and OAuth state', () => {
  const crypto = new WebCryptoSrpCrypto();

  it('derives the S256 challenge of the RFC 7636 appendix B example', async () => {
    expect(await pkceChallengeOf(crypto, 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('creates a fresh 64-character unreserved verifier with its challenge', async () => {
    const first = await createPkcePair(crypto);
    const second = await createPkcePair(crypto);
    expect(first.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(first.verifier).not.toBe(second.verifier);
    expect(first.challenge).toBe(await pkceChallengeOf(crypto, first.verifier));
    expect(first.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('creates a random base64url state', () => {
    const state = createOAuthState(crypto);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(createOAuthState(crypto)).not.toBe(state);
  });
});

describe('safeRedirectPath', () => {
  const origin = 'https://app.example.com';

  it('keeps a same-origin path with its query and hash', () => {
    expect(safeRedirectPath('/account?tab=1#top', origin)).toBe('/account?tab=1#top');
    expect(safeRedirectPath('/', origin)).toBe('/');
  });

  it('refuses anything that could leave the origin', () => {
    for (const raw of ['', 'account', '//evil.com', '/\\evil.com', 'https://evil.com/', '/a\nb', '/a\\b', 42, null]) {
      expect(safeRedirectPath(raw, origin)).toBeNull();
    }
  });
});
