import * as crypto from 'node:crypto';
import type { IJwtVerifier } from '@/sdk/domain/ports/out/jwt-verifier';
import type { JsonWebKeyMaterial } from '@/sdk/domain/ports/out/user-pool-key-source';

/**
 * RS256 JWT signature verifier backed by Node's built-in `node:crypto` module.
 * Zero external runtime dependencies.
 */
export class NodeJwtVerifier implements IJwtVerifier {
  verifyRs256(params: {
    readonly signingInput: string;
    readonly signatureBase64Url: string;
    readonly jwk: JsonWebKeyMaterial;
  }): boolean {
    try {
      const publicKey = crypto.createPublicKey({
        key: params.jwk as crypto.JsonWebKey,
        format: 'jwk',
      });
      const signature = Buffer.from(params.signatureBase64Url, 'base64url');
      return crypto.verify(
        'RSA-SHA256',
        Buffer.from(params.signingInput, 'utf8'),
        publicKey,
        signature,
      );
    } catch {
      return false;
    }
  }
}
