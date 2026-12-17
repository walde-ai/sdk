import { type Result, err, ok } from '@/std';
import { WaldeConfigurationError, type WaldeError, WaldeUsageError, toWaldeError } from '@/sdk/domain/errors';
import { createOAuthState, createPkcePair } from '@/sdk/domain/entities/auth/oauth-pkce';
import { safeRedirectPath } from '@/sdk/domain/entities/auth/safe-redirect-path';
import type { UserPoolConfig, UserPoolFederationConfig } from '@/sdk/domain/entities/auth/user-pool-config';
import type { IBrowserNavigator } from '@/sdk/domain/ports/out/browser-navigator';
import type { IOAuthTransactionStore } from '@/sdk/domain/ports/out/oauth-transaction-store';
import type { ISrpCrypto } from '@/sdk/domain/ports/out/srp-crypto';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';

export const OAUTH_SCOPES = 'openid email profile';
export const GOOGLE_IDENTITY_PROVIDER = 'Google';

export interface StartGoogleSignInInput {
  readonly poolSelector: string | undefined;
  readonly redirect: unknown;
}

/** The pool's Google entry of the user-pools manifest, or the configuration error naming the pool. */
export function googleFederationOf(pool: UserPoolConfig): Result<UserPoolFederationConfig, WaldeError> {
  const entry = (pool.federation ?? []).find((candidate) => candidate.provider === 'google');
  if (entry === undefined) {
    return err(
      new WaldeConfigurationError(`User pool "${pool.name}" has no Google identity provider.`, {
        pool: pool.name,
      }),
    );
  }
  return ok(entry);
}

/** The origin of the page's URL, or `null` when it has none. */
export function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

export function outsideBrowserError(): WaldeUsageError {
  return new WaldeUsageError(
    'Google sign-in runs in a browser: it needs window.location and sessionStorage.',
  );
}

/**
 * Starts a Google sign-in: stores a PKCE verifier and a random `state` for the
 * pool, then navigates to the pool's authorize endpoint with
 * `identity_provider=Google`. Resolves to an error only when it does not
 * navigate.
 */
export class StartGoogleSignIn {
  constructor(
    private readonly manifestReader: IUserPoolManifestReader,
    private readonly transactionStore: IOAuthTransactionStore,
    private readonly navigator: IBrowserNavigator,
    private readonly crypto: ISrpCrypto,
  ) {}

  async execute(input: StartGoogleSignInInput): Promise<Result<undefined, WaldeError>> {
    const currentUrl = this.navigator.currentUrl();
    const origin = currentUrl === null ? null : originOf(currentUrl);
    if (origin === null || !this.transactionStore.available()) {
      return err(outsideBrowserError());
    }

    let redirect: string | null = null;
    if (input.redirect !== undefined) {
      redirect = safeRedirectPath(input.redirect, origin);
      if (redirect === null) {
        return err(
          new WaldeUsageError('The Google sign-in redirect must be a same-origin path starting with "/".', {
            redirect: typeof input.redirect === 'string' ? input.redirect : null,
          }),
        );
      }
    }

    const poolResult = await this.manifestReader.resolvePool(input.poolSelector);
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }
    const pool = poolResult.value;
    const google = googleFederationOf(pool);
    if (google.isErr()) {
      return err(google.error);
    }

    let authorizeUrl: URL;
    try {
      const pkce = await createPkcePair(this.crypto);
      const state = createOAuthState(this.crypto);
      authorizeUrl = new URL(google.value.authorizeUrl);
      authorizeUrl.searchParams.set('identity_provider', GOOGLE_IDENTITY_PROVIDER);
      authorizeUrl.searchParams.set('response_type', 'code');
      authorizeUrl.searchParams.set('client_id', pool.clientId);
      authorizeUrl.searchParams.set('redirect_uri', `${origin}${google.value.callbackPath}`);
      authorizeUrl.searchParams.set('scope', OAUTH_SCOPES);
      authorizeUrl.searchParams.set('state', state);
      authorizeUrl.searchParams.set('code_challenge', pkce.challenge);
      authorizeUrl.searchParams.set('code_challenge_method', 'S256');
      this.transactionStore.save(pool.name, { state, verifier: pkce.verifier, redirect });
    } catch (error) {
      return err(toWaldeError(error));
    }

    this.navigator.navigate(authorizeUrl.toString());
    return ok(undefined);
  }
}
