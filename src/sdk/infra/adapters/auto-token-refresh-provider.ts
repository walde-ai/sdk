import { TokenRefreshProvider } from '@/sdk/domain/ports/out/token-refresh-provider';
import { Credentials } from '@/sdk/domain/entities';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { CognitoTokenRefreshProvider } from './cognito-token-refresh-provider';
import { RunTokenRefreshProvider } from './run-token-refresh-provider';

interface AutoTokenRefreshProviderConfig {
  /** The platform API endpoint the run-token refresh route lives under. */
  endpoint: string;
  /** The Cognito app client id (the user-credential refresh path). */
  clientId: string;
  /** The Cognito region (the user-credential refresh path). */
  region: string;
  /** Injectable fetch for tests; the global fetch when absent. */
  fetchImpl?: typeof fetch;
}

/**
 * The credentials-kind dispatch `MakeWaldeAdmin` backfills its token
 * refresh provider with: a presented run token (a JWT whose `type` claim is
 * `run` — the launcher-written, self-refreshing platform credential)
 * refreshes through the platform route; every other credential (Cognito
 * users' opaque refresh tokens) refreshes through Cognito exactly as
 * before. The dispatch is per call, on the in-band claim, so one
 * composition serves both credential kinds — the container's CLI needs no
 * separate wiring to keep its run credential alive.
 */
export class AutoTokenRefreshProvider implements TokenRefreshProvider {
  private readonly runTokenRefreshProvider: RunTokenRefreshProvider | undefined;
  private readonly cognitoTokenRefreshProvider: CognitoTokenRefreshProvider;

  constructor(config: AutoTokenRefreshProviderConfig) {
    this.runTokenRefreshProvider = config.endpoint !== ''
      ? new RunTokenRefreshProvider({ endpoint: config.endpoint, fetchImpl: config.fetchImpl })
      : undefined;
    this.cognitoTokenRefreshProvider = new CognitoTokenRefreshProvider(config.clientId, config.region);
  }

  public async refreshTokens(refreshToken: string): Promise<Credentials> {
    if (isRunToken(refreshToken)) {
      if (this.runTokenRefreshProvider === undefined) {
        throw new WaldeConfigurationError('No API endpoint configured for the run-token refresh route');
      }
      return this.runTokenRefreshProvider.refreshTokens(refreshToken);
    }
    return this.cognitoTokenRefreshProvider.refreshTokens(refreshToken);
  }
}

/**
 * The dispatch test: a run token is a three-segment JWT whose payload's
 * `type` claim is `run`. Decoding is unverified — it selects a refresh
 * path, never authenticates (the platform route and Cognito own the real
 * verification).
 */
function isRunToken(refreshToken: string): boolean {
  const segments = refreshToken.split('.');
  if (segments.length !== 3) {
    return false;
  }
  try {
    const payload = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf-8'));
    if (typeof payload !== 'object' || payload === null) {
      return false;
    }
    return (payload as Record<string, unknown>).type === 'run';
  } catch {
    return false;
  }
}
