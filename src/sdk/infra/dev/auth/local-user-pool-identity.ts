export interface LocalUserPoolIdentityParams {
  readonly poolName: string;
  readonly userPoolId: string;
  readonly clientId: string;
  readonly port: number;
}

/**
 * Local identifiers for one user pool served by `WaldeDevServer` under
 * `walde dev`. `userPoolId` (`local_<PascalCase>`) and `clientId` (26-char
 * random ID generated once) come from Part 2's `LocalUserPoolStore` (`pool.json`).
 * Exported from `@walde.ai/sdk/node` so Part 4's local handler verifier reads
 * the expected issuer and client ID from the same source of truth.
 */
export class LocalUserPoolIdentity {
  public readonly poolName: string;
  public readonly userPoolId: string;
  public readonly clientId: string;
  public readonly region: 'local' = 'local';
  public readonly endpoint: string;
  public readonly issuer: string;

  constructor(params: LocalUserPoolIdentityParams) {
    this.poolName = params.poolName;
    this.userPoolId = params.userPoolId;
    this.clientId = params.clientId;
    this.endpoint = `/_walde/auth/${params.poolName}`;
    this.issuer = `http://localhost:${params.port}/_walde/auth/${params.poolName}`;
  }
}
