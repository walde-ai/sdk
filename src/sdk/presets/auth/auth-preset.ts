import { WaldeConfigurationError } from '@/sdk/domain/errors';
import {
  WaldeIdentityProvider,
  type WaldeIdentityProviderDefinition,
} from '@/sdk/domain/entities/identity-provider';
import { WALDE_PRESET_CHECK, WaldePreset } from '@/sdk/domain/entities/preset';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/resource-names';
import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import type { WaldeUserAttributeDefinition, WaldeUserAttributeType } from '@/sdk/domain/entities/user-attribute';
import type { WaldeUserGroupDefinition } from '@/sdk/domain/entities/user-group';
import {
  WaldeUserPool,
  type WaldeUserPoolClass,
  type WaldeUserPoolMfa,
  type WaldeUserPoolPasswordPolicy,
} from '@/sdk/domain/entities/user-pool';
import { WaldeAuthMeApi, type WaldeAuthMeApiClass } from './me-api';

/** The pool settings `WaldeAuthPreset` accepts, under the names `WaldeUserPool` gives them. */
export type WaldeAuthPresetPoolSettingName =
  | 'selfSignUp'
  | 'groups'
  | 'attributes'
  | 'passwordPolicy'
  | 'mfa'
  | 'default'
  | 'terminationProtection'
  | 'identityProviders'
  | 'oauthCallbackPath';

const POOL_SETTING_NAMES: readonly WaldeAuthPresetPoolSettingName[] = Object.freeze([
  'selfSignUp',
  'groups',
  'attributes',
  'passwordPolicy',
  'mfa',
  'default',
  'terminationProtection',
  'identityProviders',
  'oauthCallbackPath',
]);

/** Every static member a subclass of `WaldeAuthPreset` may declare. */
const ACCEPTED_OVERRIDES: readonly string[] = Object.freeze(['poolName', 'pool', ...POOL_SETTING_NAMES]);

/** The own static names every class carries, which are never settings. */
const CLASS_OWN_NAMES: ReadonlySet<string> = new Set(['length', 'name', 'prototype']);

/** The name of the pool the preset instantiates when `poolName` is not overridden. */
export const WALDE_AUTH_PRESET_DEFAULT_POOL_NAME = 'users';

const USER_POOL_CLASS_SUFFIX = 'UserPool';

/**
 * The settings the preset gives the pool it instantiates; every other pool
 * setting keeps the `WaldeUserPool` default.
 */
const PRESET_POOL_DEFAULTS: Readonly<Partial<Record<WaldeAuthPresetPoolSettingName, unknown>>> = Object.freeze({
  selfSignUp: true,
  identityProviders: Object.freeze([
    WaldeIdentityProvider.google({ clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' }),
  ]),
  oauthCallbackPath: '/auth/callback',
});

/**
 * The settings a subclass overrides: the keys among the pool settings whose
 * type on the subclass is not the optional one `WaldeAuthPreset` declares.
 */
type OverriddenPoolSettings<TPreset> = {
  [K in WaldeAuthPresetPoolSettingName]: K extends keyof TPreset
    ? Record<never, never> extends Pick<TPreset, K>
      ? never
      : K
    : never;
}[WaldeAuthPresetPoolSettingName];

/**
 * The type of the pool a `WaldeAuthPreset` subclass instantiates: the
 * `WaldeUserPool` class with each overridden setting replaced by the
 * override's own type, so declared groups and attributes keep their literal
 * types, as they do on a pool subclass.
 */
export type WaldeAuthPresetBuiltUserPool<TPreset> =
  (new () => WaldeUserPool) &
  Omit<typeof WaldeUserPool, 'prototype' | OverriddenPoolSettings<TPreset>> &
  { readonly prototype: WaldeUserPool } &
  { readonly [K in OverriddenPoolSettings<TPreset>]: TPreset[K & keyof TPreset] };

/**
 * The pool class of a `WaldeAuthPreset` subclass: the `pool` override's type
 * when the subclass hands a pool over, the type of the pool it instantiates
 * otherwise. The generated user pool registries name a preset's pool with
 * it, as `WaldeAuthPresetUserPool<typeof Auth>`.
 */
export type WaldeAuthPresetUserPool<TPreset> = TPreset extends { readonly pool: infer TPool extends WaldeUserPoolClass }
  ? TPool
  : WaldeAuthPresetBuiltUserPool<TPreset>;

const BUILT_POOLS = new WeakMap<object, WaldeUserPoolClass>();

function quote(name: string): string {
  return `"${name}"`;
}

/**
 * The static members the subclass chain declares below `WaldeAuthPreset`,
 * the nearest declaration winning, in declaration order.
 */
function declaredSettings(presetClass: object): Map<string, unknown> {
  const settings = new Map<string, unknown>();
  let current: unknown = presetClass;
  while (typeof current === 'function' && current !== WaldeAuthPreset && current !== Function.prototype) {
    for (const name of Object.getOwnPropertyNames(current)) {
      if (CLASS_OWN_NAMES.has(name) || settings.has(name)) {
        continue;
      }
      settings.set(name, (current as unknown as Record<string, unknown>)[name]);
    }
    current = Object.getPrototypeOf(current);
  }
  return settings;
}

function isUserPoolClass(value: unknown): value is WaldeUserPoolClass {
  return (
    typeof value === 'function' &&
    value !== WaldeUserPool &&
    (value as { prototype?: unknown }).prototype instanceof WaldeUserPool
  );
}

/**
 * The class name a pool name gives the pool the preset builds, refused when
 * `UserPoolDefinitionReader` would not read the class back as that pool.
 */
function poolClassName(poolName: unknown): string {
  if (typeof poolName !== 'string' || !RESOURCE_NAME_PATTERN.test(poolName)) {
    throw new WaldeConfigurationError(
      `poolName ${typeof poolName === 'string' ? `"${poolName}"` : `is ${typeof poolName}, which`} is not a pool name: one to sixty lowercase letters, digits or dashes that never start or end with a dash.`,
      { poolName },
    );
  }
  const stem = kebabToPascal(poolName);
  if (pascalToKebab(stem) !== poolName) {
    throw new WaldeConfigurationError(
      `poolName "${poolName}" cannot name a pool class: "${stem}${USER_POOL_CLASS_SUFFIX}" reads back as "${pascalToKebab(stem)}". Start every dash-separated part with a letter.`,
      { poolName },
    );
  }
  return `${stem}${USER_POOL_CLASS_SUFFIX}`;
}

function buildPool(settings: ReadonlyMap<string, unknown>): WaldeUserPoolClass {
  const className = poolClassName(settings.has('poolName') ? settings.get('poolName') : WALDE_AUTH_PRESET_DEFAULT_POOL_NAME);
  // Named evaluation gives the class its computed name, which is what
  // `UserPoolDefinitionReader.fromClass` names the pool from.
  const holder: Record<string, WaldeUserPoolClass> = { [className]: class extends WaldeUserPool {} };
  const built = holder[className];
  Object.defineProperty(built, 'name', { value: className });
  for (const setting of POOL_SETTING_NAMES) {
    const declared = settings.has(setting);
    if (!declared && !(setting in PRESET_POOL_DEFAULTS)) {
      continue;
    }
    Object.defineProperty(built, setting, {
      value: declared ? settings.get(setting) : PRESET_POOL_DEFAULTS[setting],
      enumerable: true,
      writable: false,
      configurable: false,
    });
  }
  return built;
}

/**
 * `WaldeAuthPreset`, the native auth preset: a managed user pool where users
 * sign in with Google or with email and password, and the `me` API that
 * reads the signed-in user.
 *
 * Extended with no overrides, it instantiates a pool named `users` with
 * `selfSignUp` true, Google sign-in from the site variable `GOOGLE_CLIENT_ID`
 * and the site secret `GOOGLE_CLIENT_SECRET`, and `oauthCallbackPath`
 * `/auth/callback`. A subclass overrides any `WaldeUserPool` setting under the
 * same name, plus `poolName`, with static members; or it hands a declared
 * pool over with `pool`, which excludes every other override.
 */
export abstract class WaldeAuthPreset extends WaldePreset {
  /** The name of the pool the preset instantiates; `users` by default. */
  declare static readonly poolName?: string;
  /** A declared pool to use as it is, instead of instantiating one. */
  declare static readonly pool?: WaldeUserPoolClass;
  declare static readonly selfSignUp?: boolean;
  declare static readonly groups?: Readonly<Record<string, WaldeUserGroupDefinition<boolean>>>;
  declare static readonly attributes?: Readonly<
    Record<string, WaldeUserAttributeDefinition<WaldeUserAttributeType, boolean>>
  >;
  declare static readonly passwordPolicy?: WaldeUserPoolPasswordPolicy;
  declare static readonly mfa?: WaldeUserPoolMfa;
  declare static readonly default?: boolean;
  declare static readonly terminationProtection?: boolean;
  declare static readonly identityProviders?: readonly WaldeIdentityProviderDefinition[];
  declare static readonly oauthCallbackPath?: string;

  /**
   * The preset's pool class: the `pool` override, or the pool the preset
   * instantiates, built once per subclass so every call, every grant, and
   * every auth rule see one class.
   */
  static userPool<TThis extends typeof WaldeAuthPreset>(this: TThis): WaldeAuthPresetUserPool<TThis> {
    const settings = declaredSettings(this);
    const handedOver = settings.get('pool');
    if (isUserPoolClass(handedOver)) {
      return handedOver as WaldeAuthPresetUserPool<TThis>;
    }
    const existing = BUILT_POOLS.get(this);
    if (existing !== undefined) {
      return existing as WaldeAuthPresetUserPool<TThis>;
    }
    const built = buildPool(settings);
    BUILT_POOLS.set(this, built);
    return built as WaldeAuthPresetUserPool<TThis>;
  }

  /** The auth preset contributes no store. */
  static get stores(): readonly WaldeStoreClass[] {
    return Object.freeze([]);
  }

  /** The auth preset contributes its pool. */
  static get userPools(): readonly WaldeUserPoolClass[] {
    return Object.freeze([this.userPool() as WaldeUserPoolClass]);
  }

  /** The auth preset contributes one API, `me`, deployed as `<preset>-me`. */
  static get apis(): { readonly me: WaldeAuthMeApiClass } {
    return Object.freeze({ me: WaldeAuthMeApi.for(this.userPool() as WaldeUserPoolClass) });
  }

  /**
   * Refuses, before the push reads the preset, a member that is not an
   * accepted override, `pool` beside any other override, a `pool` that is
   * not a pool class, and a `poolName` that cannot name a pool.
   */
  static [WALDE_PRESET_CHECK](this: typeof WaldeAuthPreset, presetName: string): void {
    const settings = declaredSettings(this);
    const unknownNames = [...settings.keys()].filter((name) => !ACCEPTED_OVERRIDES.includes(name));
    if (unknownNames.length > 0) {
      throw new WaldeConfigurationError(
        `The preset "${presetName}" declares ${unknownNames.map(quote).join(', ')}, which WaldeAuthPreset does not accept; it accepts ${ACCEPTED_OVERRIDES.join(', ')}.`,
        { presetName, unknownNames },
      );
    }
    if (settings.has('pool')) {
      const pool = settings.get('pool');
      if (!isUserPoolClass(pool)) {
        throw new WaldeConfigurationError(
          `The preset "${presetName}" sets "pool" to a value that is not a class extending WaldeUserPool.`,
          { presetName },
        );
      }
      const conflicts = [...settings.keys()].filter((name) => name !== 'pool');
      if (conflicts.length > 0) {
        throw new WaldeConfigurationError(
          `The preset "${presetName}" sets "pool" and ${conflicts.map(quote).join(', ')}; configure the pool in ${pool.name} instead.`,
          { presetName, conflicts },
        );
      }
      return;
    }
    poolClassName(settings.has('poolName') ? settings.get('poolName') : WALDE_AUTH_PRESET_DEFAULT_POOL_NAME);
  }
}
