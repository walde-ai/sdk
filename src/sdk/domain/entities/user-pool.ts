import type { Option } from '@/std';
import {
  DEFAULT_OAUTH_CALLBACK_PATH,
  type WaldeIdentityProviderDefinition,
} from './identity-provider';
import type { WaldeUserAttributeDefinition, WaldeUserAttributeType } from './user-attribute';
import type { WaldeUserGroupDefinition } from './user-group';
import { WaldeUserPoolGrant } from './user-pool-grant';

/**
 * Multi-factor authentication modes supported on a `WaldeUserPool` (backed by TOTP).
 */
export type WaldeUserPoolMfa = 'off' | 'optional' | 'required';

/**
 * Password complexity policy for a `WaldeUserPool`. All five fields are required.
 */
export interface WaldeUserPoolPasswordPolicy {
  readonly minimumLength: number;
  readonly requireUppercase: boolean;
  readonly requireLowercase: boolean;
  readonly requireNumbers: boolean;
  readonly requireSymbols: boolean;
}

/**
 * The static side of any user pool class extending `WaldeUserPool`.
 */
export type WaldeUserPoolClass = typeof WaldeUserPool;

/**
 * Maps a declared custom attribute type literal to its TypeScript runtime type.
 */
type AttributeScalarType<TType extends WaldeUserAttributeType> =
  TType extends 'string'
    ? string
    : TType extends 'number'
      ? number
      : TType extends 'boolean'
        ? boolean
        : never;

type AttributeValueType<TDescriptor> =
  TDescriptor extends WaldeUserAttributeDefinition<infer TType, infer TRequired>
    ? [TRequired] extends [true]
      ? AttributeScalarType<TType>
      : Option<AttributeScalarType<TType>>
    : never;

/**
 * The union of declared group names of a user pool class, or `never` when the
 * pool declares no groups (including when it does not redeclare `groups`).
 */
export type WaldeUserPoolGroupName<TPool extends WaldeUserPoolClass> =
  string extends keyof TPool['groups']
    ? never
    : Extract<keyof TPool['groups'], string>;

/**
 * The read shape of a user pool's declared custom attributes: required
 * attributes have their direct TypeScript type, optional ones have `Option<T>`.
 */
export type WaldeUserPoolAttributeValues<TPool extends WaldeUserPoolClass> =
  string extends keyof TPool['attributes']
    ? Readonly<Record<never, never>>
    : {
        readonly [K in Extract<keyof TPool['attributes'], string>]: AttributeValueType<
          TPool['attributes'][K]
        >;
      };

/**
 * Augmentable registry interface populated by the auto-managed registry files
 * (`dev/cloud/src/walde-user-pool-registry.ts` and the user pools block of
 * `dev/ui/types/walde-cloud-api/index.d.ts`).
 *
 * When a project declares pools, the generated files augment this interface
 * with `pools` (mapping kebab-case pool names to pool class types) and
 * `default` (the default pool class type). With no pool declared, this
 * interface stays empty.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface WaldeUserPoolRegistry {}

/**
 * Canonical Cognito username derivation for Walde email-only user pools:
 * lowercases the email with JavaScript's locale-independent lowercase without
 * trimming or altering any other character.
 */
export function userPoolUsername(email: string): string {
  return email.toLowerCase();
}

const DEFAULT_GROUPS: Readonly<Record<string, WaldeUserGroupDefinition<boolean>>> = Object.freeze({});
const DEFAULT_ATTRIBUTES: Readonly<
  Record<string, WaldeUserAttributeDefinition<WaldeUserAttributeType, boolean>>
> = Object.freeze({});
const DEFAULT_IDENTITY_PROVIDERS: readonly WaldeIdentityProviderDefinition[] = Object.freeze([]);
const DEFAULT_PASSWORD_POLICY: WaldeUserPoolPasswordPolicy = Object.freeze({
  minimumLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumbers: true,
  requireSymbols: false,
});

/**
 * `WaldeUserPool`, the base class of every user pool a project declares.
 *
 * A user pool is one file under `dev/cloud/src/user-pools/<name>.ts` exporting
 * one named class that extends this one. All nine settings are static readonly
 * members typed widely and initialized with safe defaults so subclasses that
 * redeclare a setting with a literal keep its literal type.
 */
export class WaldeUserPool {
  static readonly SELF_SIGN_UP_ENABLED: true = true;
  static readonly SELF_SIGN_UP_DISABLED: false = false;

  static readonly MFA_OFF: 'off' = 'off';
  static readonly MFA_OPTIONAL: 'optional' = 'optional';
  static readonly MFA_REQUIRED: 'required' = 'required';

  static readonly TERMINATION_PROTECTION_ENABLED: true = true;
  static readonly TERMINATION_PROTECTION_DISABLED: false = false;

  static readonly selfSignUp: boolean = WaldeUserPool.SELF_SIGN_UP_DISABLED;
  static readonly groups: Readonly<Record<string, WaldeUserGroupDefinition<boolean>>> = DEFAULT_GROUPS;
  static readonly attributes: Readonly<
    Record<string, WaldeUserAttributeDefinition<WaldeUserAttributeType, boolean>>
  > = DEFAULT_ATTRIBUTES;
  static readonly passwordPolicy: WaldeUserPoolPasswordPolicy = DEFAULT_PASSWORD_POLICY;
  static readonly mfa: WaldeUserPoolMfa = WaldeUserPool.MFA_OFF;
  static readonly default: boolean = false;
  static readonly terminationProtection: boolean = WaldeUserPool.TERMINATION_PROTECTION_ENABLED;
  /**
   * External identity providers users may sign in with, built with
   * `WaldeIdentityProvider.google(...)`. A pool with a provider must enable
   * `selfSignUp`, and always links a provider identity to the user of the same
   * email.
   */
  static readonly identityProviders: readonly WaldeIdentityProviderDefinition[] = DEFAULT_IDENTITY_PROVIDERS;
  /**
   * The path on every site origin the provider sign-in returns to. Starts with
   * `/`, contains no `?` or `#`, and never starts with `/_walde/`.
   */
  static readonly oauthCallbackPath: string = DEFAULT_OAUTH_CALLBACK_PATH;

  /**
   * Start a permission grant for this user pool class. Chain the capability
   * methods this handler needs and place the result in `readonly permissions`.
   */
  static grant<TPoolClass extends WaldeUserPoolClass>(
    this: TPoolClass,
  ): WaldeUserPoolGrant<TPoolClass, never> {
    return new WaldeUserPoolGrant<TPoolClass, never>(this, []);
  }
}
