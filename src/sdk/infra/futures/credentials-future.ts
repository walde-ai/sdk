import { Future, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { Credentials } from '@/sdk/domain/entities';
import type { CredentialsFailure, CredentialsFailureCode, CredentialsResult } from '@/sdk/domain/entities/credentials-failure';
import { GetCredentials } from '@/sdk/domain/interactors/get-credentials';
import { RefreshCredentials } from '@/sdk/domain/interactors/refresh-credentials';
import { WaldeCredentialsError, WaldeUsageError } from '@/sdk/domain/errors';

/**
 * Threshold in milliseconds (5 minutes) for auto-refresh
 */
const AUTO_REFRESH_THRESHOLD_MS = 5 * 60 * 1000;

/**
 * Get valid credentials, automatically refreshing if needed
 * @param parent WaldeAdmin instance for config access
 * @returns Valid credentials
 */
async function getValidCredentials(parent: WaldeAdmin): Promise<Credentials> {
  const config = parent.getConfig();
  const getCredentialsInteractor = new GetCredentials(config.credentialsProvider);
  const credentials = await getCredentialsInteractor.execute();

  const timeToExpiry = credentials.timeToExpirationMs();

  // Auto-refresh if token is expired or about to expire (≤5 minutes left)
  if (timeToExpiry <= AUTO_REFRESH_THRESHOLD_MS) {
    if (!credentials.refreshToken) {
      // No refresh token available - return credentials as-is
      // This will likely result in authentication errors when used
      return credentials;
    }

    const refreshInteractor = new RefreshCredentials(
      config.credentialsProvider,
      config.tokenRefreshProvider
    );
    return await refreshInteractor.execute();
  } else {
    return credentials;
  }
}

/**
 * The failure of a step, with the text of the error and the code beside it.
 * The code is not enumerable, so that for a caller who compares, prints or
 * serializes the result it stays the `Err` with a text.
 */
function credentialsFailure(error: any): CredentialsFailure {
  const code: CredentialsFailureCode = error instanceof WaldeCredentialsError ? error.code : 'other';
  return Object.defineProperty(err(error.message), 'code', { value: code, enumerable: false }) as CredentialsFailure;
}

/** A `Future<string, WaldeAdmin>` whose failure has a code; the two types are interchangeable. */
export type CredentialsTokenFuture = { resolve(): Promise<CredentialsResult<string>> } & Future<string, WaldeAdmin>;

export class CredentialsFuture extends Future<Credentials, WaldeAdmin> {
  private operation: 'get' | 'refresh' | 'getToken' | null = null;

  constructor({ parent }: { parent: WaldeAdmin }) {
    super({ parent });
  }

  get(): CredentialsFuture {
    const future = new CredentialsFuture({ parent: this.parent });
    future.operation = 'get';
    return future;
  }

  refresh(): CredentialsFuture {
    const future = new CredentialsFuture({ parent: this.parent });
    future.operation = 'refresh';
    return future;
  }

  getToken(): CredentialsTokenFuture {
    return new TokenFuture({ parent: this.parent });
  }

  async resolve(): Promise<CredentialsResult<Credentials>> {
    try {
      const config = this.parent.getConfig();
      
      if (this.operation === 'get') {
        const credentials = await getValidCredentials(this.parent);
        return ok(credentials);
      } else if (this.operation === 'refresh') {
        const interactor = new RefreshCredentials(
          config.credentialsProvider,
          config.tokenRefreshProvider
        );
        const credentials = await interactor.execute();
        return ok(credentials);
      } else {
        throw new WaldeUsageError('No operation specified');
      }
    } catch (error: any) {
      return credentialsFailure(error);
    }
  }
}

class TokenFuture extends Future<string, WaldeAdmin> {
  constructor({ parent }: { parent: WaldeAdmin }) {
    super({ parent });
  }

  async resolve(): Promise<CredentialsResult<string>> {
    try {
      const credentials = await getValidCredentials(this.parent);
      
      if (!credentials.isComplete()) {
        throw new WaldeCredentialsError('no-credentials', 'No valid credentials available');
      }

      return ok(credentials.idToken);
    } catch (error: any) {
      return credentialsFailure(error);
    }
  }
}
