import { TokenProvider } from '../../domain/ports/in/token-provider';
import { CredentialsProvider } from '@/sdk/domain/ports/out/credentials-provider';
import { Credentials } from '@/sdk/domain/entities';
import {
  WaldeAuthenticationError,
  WaldeConfigurationError,
  WaldeError,
  WaldeNetworkError,
  WaldeSystemError,
  toWaldeError,
} from '@/sdk/domain/errors';
import { RefreshCredentials } from '@/sdk/domain/interactors/refresh-credentials';
import { TokenRefreshProvider } from '@/sdk/domain/ports/out/token-refresh-provider';

/**
 * Threshold in milliseconds (5 minutes) for auto-refresh
 */
const AUTO_REFRESH_THRESHOLD_MS = 5 * 60 * 1000;

/** Why the stored credentials could not be used: `details.reason` of the error. */
type CredentialsFailureReason = 'missing' | 'permission-denied' | 'inaccessible' | 'invalid-json' | 'load-failed';

/** The `code` and `path` Node puts on a file system error, when the thrown value has them. */
function fileErrorFacts(error: unknown): { code?: string; path?: string } {
  if (typeof error !== 'object' || error === null) {
    return {};
  }
  const { code, path } = error as { code?: unknown; path?: unknown };
  return {
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof path === 'string' ? { path } : {}),
  };
}

/**
 * The error a caller of the token provider receives for what the credentials
 * provider or the refresh threw. Only `ENOENT` says that the file is not
 * found; an error is about the file only when it carries the file's path, and
 * every other one is named by its own message. A network error stays one,
 * because logging in again does not help without a connection.
 */
function toTokenError(error: unknown): WaldeError {
  if (error instanceof WaldeAuthenticationError || error instanceof WaldeConfigurationError) {
    return error;
  }
  if (error instanceof WaldeNetworkError) {
    return new WaldeNetworkError(`Token refresh failed: ${error.message}`, error.cause, error.details);
  }
  if (error instanceof WaldeSystemError) {
    return new WaldeAuthenticationError(`Token refresh failed: ${error.message}`);
  }

  const cause = error instanceof Error ? error.message : String(error);
  const facts = fileErrorFacts(error);
  const { code, path } = facts;
  const failure = (reason: CredentialsFailureReason, message: string): WaldeAuthenticationError =>
    new WaldeAuthenticationError(message, { reason, ...facts, cause });

  if (code === 'ENOENT') {
    return failure('missing', path === undefined ? 'Credentials file not found' : `Credentials file not found: ${path}`);
  }
  if (path !== undefined && (code === 'EACCES' || code === 'EPERM')) {
    return failure('permission-denied', `Permission denied on the credentials file ${path}: ${cause}`);
  }
  if (path !== undefined && code !== undefined) {
    return failure('inaccessible', `Credentials file ${path} cannot be accessed: ${cause}`);
  }
  if (error instanceof SyntaxError) {
    return failure('invalid-json', `Stored credentials are not valid JSON: ${cause}`);
  }
  return failure('load-failed', `Credentials could not be loaded: ${cause}`);
}

/**
 * Default implementation of TokenProvider using CredentialsProvider
 * with automatic token refresh on expiry
 */
export class DefaultTokenProvider implements TokenProvider {
  private readonly refreshInteractor?: RefreshCredentials;

  constructor(
    private readonly credentialsProvider: CredentialsProvider,
    tokenRefreshProvider?: TokenRefreshProvider
  ) {
    if (tokenRefreshProvider) {
      this.refreshInteractor = new RefreshCredentials(
        this.credentialsProvider,
        {
          // The refresh provider's own errors become system errors, so that
          // they are never read as errors of the credentials file.
          refreshTokens: async (refreshToken: string): Promise<Credentials> => {
            try {
              return await tokenRefreshProvider.refreshTokens(refreshToken);
            } catch (error) {
              throw toWaldeError(error);
            }
          },
        }
      );
    }
  }

  private async getRefreshedCredentials(): Promise<Credentials> {
    const credentials = await this.credentialsProvider.retrieve();
    const timeToExpiry = credentials.timeToExpirationMs();

    if (timeToExpiry <= AUTO_REFRESH_THRESHOLD_MS) {
      if (!credentials.refreshToken) {
        throw new WaldeAuthenticationError(
          'Token is expired or expiring soon, but no refresh token is available. Please log in again.'
        );
      }

      if (!this.refreshInteractor) {
        throw new WaldeConfigurationError(
          'Cognito client ID not configured for auto-refresh. Cannot refresh expired token.'
        );
      }

      return await this.refreshInteractor.execute();
    }

    return credentials;
  }

  private async getUsableCredentials(): Promise<Credentials> {
    try {
      return await this.getRefreshedCredentials();
    } catch (error) {
      throw toTokenError(error);
    }
  }

  /**
   * Get the id token for REST API authentication
   * Automatically refreshes token if expired or expiring within 5 minutes
   */
  public async getIdToken(): Promise<string> {
    const credentials = await this.getUsableCredentials();
    return credentials.idToken;
  }

  /**
   * Get the access token for WebSocket authentication
   * Automatically refreshes token if expired or expiring within 5 minutes
   */
  public async getAccessToken(): Promise<string> {
    const credentials = await this.getUsableCredentials();
    return credentials.accessToken;
  }
}
