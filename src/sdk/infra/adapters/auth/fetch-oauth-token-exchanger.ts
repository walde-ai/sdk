import { type Result, err, ok } from '@/std';
import {
  WaldeAuthFlowError,
  type WaldeError,
  WaldeNetworkError,
  WaldeUnexpectedError,
} from '@/sdk/domain/errors';
import type {
  IOAuthTokenExchanger,
  OAuthCodeExchange,
} from '@/sdk/domain/ports/out/oauth-token-exchanger';
import type { AuthTokensResponse } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import { type FetchImplementation, globalFetch } from '../http-request-handler';

function readJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * `IOAuthTokenExchanger` over `fetch`: posts the `authorization_code` grant
 * with the PKCE verifier to the pool's `/oauth2/token` endpoint, as a public
 * client (no secret). Speaks the same contract to Cognito and to the local
 * auth server of `walde dev`. A 4xx answer is the code refused
 * (`oauth-exchange-failed`, with the provider's `error` and
 * `error_description` in `details`); a 5xx or a transport failure is a
 * `WaldeNetworkError`.
 */
export class FetchOAuthTokenExchanger implements IOAuthTokenExchanger {
  private readonly fetchImpl: FetchImplementation;

  constructor(fetchImpl?: FetchImplementation) {
    this.fetchImpl = fetchImpl ?? globalFetch;
  }

  async exchange(params: OAuthCodeExchange): Promise<Result<AuthTokensResponse, WaldeError>> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: params.clientId,
      code: params.code,
      redirect_uri: params.redirectUri,
      code_verifier: params.verifier,
    });

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(params.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      text = await response.text();
    } catch (error) {
      return err(
        new WaldeNetworkError(
          'Network error while exchanging the Google sign-in code.',
          error instanceof Error ? error : new Error(String(error)),
        ),
      );
    }

    if (response.status >= 500) {
      return err(
        new WaldeNetworkError(
          `The token endpoint failed (HTTP ${response.status}).`,
          new Error(`HTTP ${response.status}`),
          { statusCode: response.status },
        ),
      );
    }

    const record = readJsonObject(text);
    if (!response.ok) {
      const providerError = typeof record?.['error'] === 'string' ? record['error'] : '';
      const providerMessage =
        typeof record?.['error_description'] === 'string' ? record['error_description'] : '';
      return err(
        new WaldeAuthFlowError(
          'oauth-exchange-failed',
          'The Google sign-in could not be completed. Please sign in again.',
          { providerError, providerMessage, statusCode: response.status },
        ),
      );
    }

    const idToken = record?.['id_token'];
    const accessToken = record?.['access_token'];
    const refreshToken = record?.['refresh_token'];
    const expiresIn = record?.['expires_in'];
    if (
      typeof idToken !== 'string' ||
      typeof accessToken !== 'string' ||
      typeof refreshToken !== 'string' ||
      typeof expiresIn !== 'number'
    ) {
      return err(
        new WaldeUnexpectedError(
          'The token endpoint answered without id_token, access_token, refresh_token, and expires_in.',
          new Error('Invalid token response'),
        ),
      );
    }
    return ok({ idToken, accessToken, refreshToken, expiresIn });
  }
}
