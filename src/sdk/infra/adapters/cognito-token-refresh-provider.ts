import {
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  type InitiateAuthCommandOutput,
} from '@aws-sdk/client-cognito-identity-provider';
import { TokenRefreshProvider } from '@/sdk/domain/ports/out/token-refresh-provider';
import { Credentials } from '@/sdk/domain/entities';
import { WaldeCredentialsError, WaldeUnexpectedError, WaldeError, WaldeNetworkError } from '@/sdk/domain/errors';

/** The AWS SDK puts the HTTP status on every error of a request that got an answer. */
function gotAnswer(error: Error): boolean {
  const { $metadata } = error as { $metadata?: { httpStatusCode?: unknown } };
  return typeof $metadata?.httpStatusCode === 'number';
}

function toRefreshError(thrown: unknown): WaldeError {
  const error = thrown instanceof Error ? thrown : new Error(String(thrown));
  if (error.name === 'NotAuthorizedException') {
    return new WaldeCredentialsError('refresh-token-refused', 'Refresh token has expired');
  }
  const message = `Failed to refresh tokens: ${error.message}`;
  return gotAnswer(error) ? new WaldeUnexpectedError(message, error) : new WaldeNetworkError(message, error);
}

/**
 * Cognito implementation of TokenRefreshProvider
 */
export class CognitoTokenRefreshProvider implements TokenRefreshProvider {
  private readonly client: CognitoIdentityProviderClient;

  constructor(
    private readonly clientId: string,
    private readonly region: string = 'eu-central-1'
  ) {
    this.client = new CognitoIdentityProviderClient({ region: this.region });
  }

  /**
   * Refresh access and ID tokens using refresh token. A refresh token Cognito
   * refuses is a `WaldeAuthenticationError`, a request without an answer a
   * `WaldeNetworkError`; the message of any other failure names its cause.
   */
  public async refreshTokens(refreshToken: string): Promise<Credentials> {
    const command = new InitiateAuthCommand({
      AuthFlow: 'REFRESH_TOKEN_AUTH',
      ClientId: this.clientId,
      AuthParameters: {
        REFRESH_TOKEN: refreshToken
      }
    });

    let response: InitiateAuthCommandOutput;
    try {
      response = await this.client.send(command);
    } catch (error) {
      throw toRefreshError(error);
    }

    if (!response.AuthenticationResult) {
      throw new WaldeUnexpectedError('No authentication result received from Cognito', new Error('Missing AuthenticationResult'));
    }

    const { AccessToken, IdToken, RefreshToken } = response.AuthenticationResult;

    if (!AccessToken || !IdToken) {
      throw new WaldeUnexpectedError('Missing tokens in refresh response', new Error('Missing AccessToken or IdToken'));
    }

    return new Credentials(
      AccessToken,
      RefreshToken || refreshToken,
      IdToken
    );
  }
}
