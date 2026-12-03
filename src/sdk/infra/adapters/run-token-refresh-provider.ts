import { TokenRefreshProvider } from '@/sdk/domain/ports/out/token-refresh-provider';
import { Credentials } from '@/sdk/domain/entities';
import { WaldeAuthenticationError } from '@/sdk/domain/errors';

interface RunTokenRefreshProviderConfig {
  /** The platform API endpoint the refresh route lives under (no trailing slash). */
  endpoint: string;
  /** Injectable fetch for tests; the global fetch when absent. */
  fetchImpl?: typeof fetch;
}

/**
 * The platform implementation of `TokenRefreshProvider` — the client half of
 * the run-token refresh contract: it POSTs `/v1/runs/token/refresh` with the
 * presented run token as the Bearer credential and maps the single-field
 * response into the SDK `Credentials` triple.
 *
 * The run token is self-refreshing by contract — the re-minted token is also
 * the next refresh credential — so all three credential slots carry the same
 * string, exactly the shape the launcher-written credentials file holds.
 * The container's in-process SDK client and the CLI both refresh through
 * this provider, which keeps the credential alive through its final minutes
 * instead of the 2026-10-20 beta incident's empty-refresh-token refusal
 * ("Token is expired or expiring soon, but no refresh token is available.
 * Please log in again.").
 */
export class RunTokenRefreshProvider implements TokenRefreshProvider {
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: RunTokenRefreshProviderConfig) {
    this.endpoint = config.endpoint.replace(/\/$/, '');
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public async refreshTokens(refreshToken: string): Promise<Credentials> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.endpoint}/v1/runs/token/refresh`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${refreshToken}`,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new WaldeAuthenticationError(`Run token refresh request failed: ${message}`);
    }

    if (!response.ok) {
      throw new WaldeAuthenticationError(await refreshErrorMessage(response));
    }

    const body = await response.json() as { payload?: { runToken?: unknown } };
    const runToken = body.payload?.runToken;
    if (typeof runToken !== 'string' || runToken === '') {
      throw new WaldeAuthenticationError('Run token refresh response missing runToken');
    }
    return new Credentials(runToken, runToken, runToken);
  }
}

async function refreshErrorMessage(response: Response): Promise<string> {
  try {
    const body = await response.json() as { payload?: { message?: unknown }; metadata?: { error?: unknown } };
    const message = body.payload?.message ?? body.metadata?.error;
    if (typeof message === 'string' && message !== '') {
      return `Run token refresh failed (${response.status}): ${message}`;
    }
  } catch {
    // fall through to the status-only message
  }
  return `Run token refresh failed (${response.status})`;
}
