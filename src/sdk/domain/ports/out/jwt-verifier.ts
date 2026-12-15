import type { JsonWebKeyMaterial } from './user-pool-key-source';

export interface IJwtVerifier {
  verifyRs256(params: {
    readonly signingInput: string;
    readonly signatureBase64Url: string;
    readonly jwk: JsonWebKeyMaterial;
  }): boolean;
}
