/**
 * Stage-specific user pool identifiers injected into every Cloud API runtime
 * (from `WALDE_USER_POOLS` in AWS Lambda or `LocalUserPoolIdentity` under
 * `walde dev`).
 */
export interface RuntimeUserPoolConfig {
  readonly name: string;
  readonly userPoolId: string;
  readonly region: string;
  readonly issuer: string;
  readonly clientId: string;
}

export interface IUserPoolConfigSource {
  getPool(poolName: string): RuntimeUserPoolConfig;
}
