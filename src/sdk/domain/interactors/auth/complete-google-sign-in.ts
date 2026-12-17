import { type Result, err, ok } from '@/std';
import { WaldeAuthFlowError, type WaldeError } from '@/sdk/domain/errors';
import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { IBrowserNavigator } from '@/sdk/domain/ports/out/browser-navigator';
import type { IOAuthTokenExchanger } from '@/sdk/domain/ports/out/oauth-token-exchanger';
import type { IOAuthTransactionStore } from '@/sdk/domain/ports/out/oauth-transaction-store';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { googleFederationOf, originOf, outsideBrowserError } from './start-google-sign-in';

const FALLBACK_REDIRECT = '/';

export interface CompleteGoogleSignInInput {
  readonly poolSelector: string | undefined;
}

export interface CompletedGoogleSignIn<P extends string> {
  readonly user: WaldeUser<P>;
  readonly redirect: string;
}

/**
 * Completes a Google sign-in on the pool's callback route: checks the
 * callback's `state` against the stored transaction, exchanges the code with
 * the stored PKCE verifier, and stores the session exactly as a password
 * sign-in does. The stored transaction is removed whatever the outcome, so a
 * callback is never completed twice.
 */
export class CompleteGoogleSignIn {
  constructor(
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly transactionStore: IOAuthTransactionStore,
    private readonly navigator: IBrowserNavigator,
    private readonly tokenExchanger: IOAuthTokenExchanger,
  ) {}

  async execute<P extends string>(
    input: CompleteGoogleSignInInput,
  ): Promise<Result<CompletedGoogleSignIn<P>, WaldeError>> {
    const currentUrl = this.navigator.currentUrl();
    const origin = currentUrl === null ? null : originOf(currentUrl);
    if (currentUrl === null || origin === null || !this.transactionStore.available()) {
      return err(outsideBrowserError());
    }

    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    const poolResult = await session.resolvePoolConfig();
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }
    const pool = poolResult.value;
    const google = googleFederationOf(pool);
    if (google.isErr()) {
      return err(google.error);
    }

    const params = new URL(currentUrl).searchParams;
    const transaction = this.transactionStore.read(pool.name);
    this.transactionStore.delete(pool.name);

    // A provider error is reported before the state check: Cognito's error redirects are not
    // proven to carry `state`, and an error creates no session.
    const providerError = params.get('error');
    if (providerError !== null) {
      const description = params.get('error_description');
      return err(
        new WaldeAuthFlowError(
          'oauth-denied',
          description !== null && description.trim().length > 0
            ? description
            : 'Google sign-in was cancelled or refused.',
          { providerError, providerMessage: description ?? '' },
        ),
      );
    }

    const state = params.get('state');
    if (transaction === null || state === null || state !== transaction.state) {
      return err(
        new WaldeAuthFlowError(
          'oauth-state-mismatch',
          'This sign-in link does not match a Google sign-in started in this browser. Please sign in again.',
        ),
      );
    }

    const code = params.get('code');
    if (code === null || code.length === 0) {
      return err(
        new WaldeAuthFlowError(
          'oauth-exchange-failed',
          'The sign-in callback carries no authorization code. Please sign in again.',
        ),
      );
    }

    const exchanged = await this.tokenExchanger.exchange({
      tokenUrl: google.value.tokenUrl,
      clientId: pool.clientId,
      code,
      verifier: transaction.verifier,
      redirectUri: `${origin}${google.value.callbackPath}`,
    });
    if (exchanged.isErr()) {
      return err(exchanged.error);
    }

    // The session refreshes through InitiateAuth REFRESH_TOKEN_AUTH like a password session.
    // Unproven live behaviour 6 (spec, Mocks and live behaviour): Cognito accepts that flow for
    // a refresh token the /oauth2/token endpoint issued.
    const saved = session.saveAuthenticatedTokens<P>({ pool, tokens: exchanged.value });
    if (saved.isErr()) {
      return err(saved.error);
    }
    return ok({ user: saved.value, redirect: transaction.redirect ?? FALLBACK_REDIRECT });
  }
}
