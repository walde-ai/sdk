import { WaldeConfigurationError } from '@/sdk/domain/errors';

export const STRIPE_SECRET_KEY = 'STRIPE_SECRET_KEY';
export const STRIPE_PUBLISHABLE_KEY = 'STRIPE_PUBLISHABLE_KEY';

const LIVE_KEY = /^(?:sk|rk|pk)_live_/;
const TEST_SECRET_KEY = /^(?:sk|rk)_test_[A-Za-z0-9_]{16,}$/;
const TEST_PUBLISHABLE_KEY = /^pk_test_[A-Za-z0-9_]{16,}$/;

/** The keys of a Stripe account in test mode, from `dev/cloud/.env.local`. Each is empty when the file has none of its form. */
export interface LocalStripeKeys {
  readonly secretKey: string;
  readonly publishableKey: string;
}

/**
 * Reads the keys of the file alone, and never those of the shell: a key that
 * somebody exported for another program must not reach the code of a project.
 *
 * @throws WaldeConfigurationError for a live key, whose payments are real
 */
export function readLocalStripeKeys(entries: ReadonlyMap<string, string>): LocalStripeKeys {
  return {
    secretKey: testKeyIn(entries, { name: STRIPE_SECRET_KEY, form: TEST_SECRET_KEY }),
    publishableKey: testKeyIn(entries, { name: STRIPE_PUBLISHABLE_KEY, form: TEST_PUBLISHABLE_KEY }),
  };
}

function testKeyIn(entries: ReadonlyMap<string, string>, { name, form }: { readonly name: string; readonly form: RegExp }): string {
  const value = (entries.get(name) ?? '').trim();
  if (LIVE_KEY.test(value)) {
    throw new WaldeConfigurationError(`${name} is a live key. walde dev only accepts a test key.`, { name });
  }
  return form.test(value) ? value : '';
}
