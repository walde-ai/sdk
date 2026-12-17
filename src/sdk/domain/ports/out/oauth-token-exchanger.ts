import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { AuthTokensResponse } from './user-pool-identity-provider';

export interface OAuthCodeExchange {
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly code: string;
  readonly verifier: string;
  readonly redirectUri: string;
}

/**
 * Exchanges an authorization code and its PKCE verifier at a pool's token
 * endpoint. A refused code resolves to `WaldeAuthFlowError`
 * `oauth-exchange-failed`.
 */
export interface IOAuthTokenExchanger {
  exchange(params: OAuthCodeExchange): Promise<Result<AuthTokensResponse, WaldeError>>;
}
