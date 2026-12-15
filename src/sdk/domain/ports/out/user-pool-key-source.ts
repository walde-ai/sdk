/**
 * Minimal JWK material required to verify an RS256 ID token signature.
 */
export interface JsonWebKeyMaterial {
  readonly kty: string;
  readonly kid?: string;
  readonly use?: string;
  readonly alg?: string;
  readonly n?: string;
  readonly e?: string;
}

export interface IUserPoolKeySource {
  getKey(params: {
    readonly poolName: string;
    readonly issuer: string;
    readonly kid: string;
  }): Promise<JsonWebKeyMaterial | null>;
}
