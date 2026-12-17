import type { WaldeIdentityProviderSpec } from './identity-provider';
import type { WaldeUserAttributeType } from './user-attribute';
import type { WaldeUserPoolClass, WaldeUserPoolMfa, WaldeUserPoolPasswordPolicy } from './user-pool';

export const USER_POOL_MAX_COUNT = 10;
export const USER_POOL_MAX_GROUPS = 100;
export const USER_POOL_MAX_ATTRIBUTES = 50;
export const USER_POOL_PASSWORD_MIN_LENGTH = 8;
export const USER_POOL_PASSWORD_MAX_LENGTH = 99;
export const USER_POOL_COGNITO_ATTRIBUTE_PREFIX = 'custom:';

/**
 * A group name is 1 to 64 characters: a lowercase letter, then lowercase
 * letters, digits, dashes or underscores.
 */
export const USER_POOL_GROUP_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * An attribute name is 1 to 20 characters: an ASCII letter, then ASCII letters
 * or digits.
 */
export const USER_POOL_ATTRIBUTE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,19}$/;

export interface UserPoolGroupSpec {
  readonly name: string;
  readonly terminationProtection: boolean;
}

export interface UserPoolAttributeSpec {
  readonly name: string;
  readonly cognitoName: string;
  readonly type: WaldeUserAttributeType;
  readonly required: boolean;
}

export interface UserPoolDefinitionParams {
  readonly poolClass: WaldeUserPoolClass;
  readonly name: string;
  readonly selfSignUp: boolean;
  readonly groups: readonly UserPoolGroupSpec[];
  readonly attributes: readonly UserPoolAttributeSpec[];
  readonly passwordPolicy: WaldeUserPoolPasswordPolicy;
  readonly mfa: WaldeUserPoolMfa;
  readonly default: boolean;
  readonly terminationProtection: boolean;
  readonly identityProviders?: readonly WaldeIdentityProviderSpec[];
  readonly oauthCallbackPath?: string;
}

/**
 * `UserPoolDefinition`, the normalized data a user pool class resolves to.
 * Produced by `UserPoolDefinitionReader` from either a pool module at push/dev
 * time or a pool class at runtime. Pure domain entity with no Node or AWS code.
 */
export class UserPoolDefinition {
  public readonly poolClass: WaldeUserPoolClass;
  public readonly name: string;
  public readonly selfSignUp: boolean;
  public readonly groups: readonly UserPoolGroupSpec[];
  public readonly attributes: readonly UserPoolAttributeSpec[];
  public readonly passwordPolicy: WaldeUserPoolPasswordPolicy;
  public readonly mfa: WaldeUserPoolMfa;
  public readonly default: boolean;
  public readonly terminationProtection: boolean;
  public readonly identityProviders: readonly WaldeIdentityProviderSpec[];
  public readonly oauthCallbackPath: string;

  constructor(params: UserPoolDefinitionParams) {
    this.poolClass = params.poolClass;
    this.name = params.name;
    this.selfSignUp = params.selfSignUp;
    this.groups = Object.freeze(params.groups.map((group) => Object.freeze({ ...group })));
    this.attributes = Object.freeze(params.attributes.map((attr) => Object.freeze({ ...attr })));
    this.passwordPolicy = Object.freeze({ ...params.passwordPolicy });
    this.mfa = params.mfa;
    this.default = params.default;
    this.terminationProtection = params.terminationProtection;
    this.identityProviders = Object.freeze(
      (params.identityProviders ?? []).map((provider) =>
        Object.freeze({
          kind: provider.kind,
          clientIdVariable: provider.clientIdVariable,
          clientSecretSecret: provider.clientSecretSecret,
        }),
      ),
    );
    this.oauthCallbackPath = params.oauthCallbackPath ?? '/auth/callback';
  }
}
