import * as crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';

import type { JsonWebKeyMaterial } from '@/sdk/domain/ports/out/user-pool-key-source';
import { NodeJwtVerifier } from '../node-jwt-verifier';

describe('NodeJwtVerifier', () => {
  const verifier = new NodeJwtVerifier();
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as unknown as JsonWebKeyMaterial;

  it('verifies a valid RS256 signature and rejects tampered input or malformed keys', () => {
    const signingInput = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1MSJ9';
    const signature = crypto
      .sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKey)
      .toString('base64url');

    expect(verifier.verifyRs256({ signingInput, signatureBase64Url: signature, jwk })).toBe(true);
    expect(
      verifier.verifyRs256({ signingInput: `${signingInput}x`, signatureBase64Url: signature, jwk }),
    ).toBe(false);
    expect(
      verifier.verifyRs256({
        signingInput,
        signatureBase64Url: signature,
        jwk: { kty: 'RSA', n: 'invalid', e: 'AQAB' },
      }),
    ).toBe(false);
  });
});
