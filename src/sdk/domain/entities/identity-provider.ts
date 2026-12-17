/**
 * External identity providers a `WaldeUserPool` can federate with.
 *
 * Google is the only provider kind. A provider names the site variable that
 * holds its OAuth client id and the site secret that holds its client secret;
 * the deploy reads both from the site environment and refuses the plan when
 * either is unset.
 */

const IDENTITY_PROVIDER_BRAND = Symbol.for('walde.identity-provider');

/** The provider kinds a pool may declare. */
export type WaldeIdentityProviderKind = 'google';

/** The serializable form a pool's provider takes in the descriptor and the manifest. */
export interface WaldeIdentityProviderSpec {
  readonly kind: WaldeIdentityProviderKind;
  readonly clientIdVariable: string;
  readonly clientSecretSecret: string;
}

/** A Google identity provider, built with `WaldeIdentityProvider.google(...)`. */
export interface WaldeGoogleIdentityProvider extends WaldeIdentityProviderSpec {
  readonly kind: 'google';
}

export interface WaldeGoogleIdentityProviderOptions {
  /** The site variable that holds the Google OAuth client id. */
  readonly clientIdVariable: string;
  /** The site secret that holds the Google OAuth client secret. */
  readonly clientSecretSecret: string;
}

/** Any provider a pool may declare. */
export type WaldeIdentityProviderDefinition = WaldeGoogleIdentityProvider;

/**
 * Factory of identity providers, used in `static readonly identityProviders`
 * of a `WaldeUserPool` or a `WaldeAuthPreset`.
 */
export class WaldeIdentityProvider {
  private constructor() {}

  /**
   * A Google identity provider. Signing in with it links the Google identity to
   * the pool's user of the same email, creating that user when none exists.
   */
  static google(options: WaldeGoogleIdentityProviderOptions): WaldeGoogleIdentityProvider {
    const provider = {
      kind: 'google' as const,
      clientIdVariable: options.clientIdVariable,
      clientSecretSecret: options.clientSecretSecret,
    };
    Object.defineProperty(provider, IDENTITY_PROVIDER_BRAND, { value: true, enumerable: false });
    return Object.freeze(provider);
  }
}

/** Whether a value was built by `WaldeIdentityProvider` (a frozen, branded object). */
export function isWaldeIdentityProvider(value: unknown): value is WaldeIdentityProviderDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[IDENTITY_PROVIDER_BRAND] === true
  );
}

/** The default `oauthCallbackPath` of a pool. */
export const DEFAULT_OAUTH_CALLBACK_PATH = '/auth/callback';

/**
 * The external providers linked to a user, read from the user's `identities`
 * attribute: Cognito's JSON array string (`[{ "providerName": "Google", ... }]`),
 * or the same entries as an array, as the local user store keeps them. Each
 * kind appears once, sorted; an entry of an unknown provider, or a value that
 * does not parse, contributes nothing.
 */
// Unproven live behaviour 8 (spec, Mocks and live behaviour): the shape of the
// native user's `identities` attribute after a link, as AdminGetUser reads it.
export function linkedProvidersFromIdentities(raw: unknown): readonly WaldeIdentityProviderKind[] {
  let entries: unknown = raw;
  if (typeof raw === 'string') {
    try {
      entries = JSON.parse(raw);
    } catch {
      return Object.freeze([]);
    }
  }
  if (!Array.isArray(entries)) {
    return Object.freeze([]);
  }
  const kinds = new Set<WaldeIdentityProviderKind>();
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const provider = typeof record.providerName === 'string'
      ? record.providerName
      : typeof record.providerType === 'string' ? record.providerType : '';
    if (provider.toLowerCase() === 'google') {
      kinds.add('google');
    }
  }
  return Object.freeze([...kinds].sort());
}
