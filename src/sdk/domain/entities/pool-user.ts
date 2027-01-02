import { type Option, none, some } from '@/std';
import { WaldeUnexpectedError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeIdentityProviderKind } from './identity-provider';
import type { WaldeUserAttributeDefinition, WaldeUserAttributeType } from './user-attribute';
import type {
  WaldeUserPoolAttributeValues,
  WaldeUserPoolClass,
  WaldeUserPoolGroupName,
} from './user-pool';
import type { UserPoolAttributeSpec, UserPoolDefinition } from './user-pool-definition';
import { isUserLanguage } from './user-language';

/**
 * Lifecycle status of a user in a Walde user pool.
 */
export type PoolUserStatus =
  | 'unconfirmed'
  | 'confirmed'
  | 'invited'
  | 'reset-required'
  | 'unknown';

/**
 * Maps a Cognito `UserStatus` string onto Walde's closed `PoolUserStatus` union.
 */
export function mapCognitoUserStatus(raw: string | undefined): PoolUserStatus {
  if (raw === 'UNCONFIRMED') {
    return 'unconfirmed';
  }
  if (raw === 'CONFIRMED') {
    return 'confirmed';
  }
  if (raw === 'FORCE_CHANGE_PASSWORD') {
    return 'invited';
  }
  if (raw === 'RESET_REQUIRED') {
    return 'reset-required';
  }
  return 'unknown';
}

/**
 * Selector naming a user by email address (the Cognito username, matched
 * case-insensitively).
 */
export interface UserPoolEmailIdentity {
  readonly email: string;
  readonly id?: never;
}

/**
 * Selector naming a user by stable immutable user id (Cognito `sub`).
 */
export interface UserPoolIdIdentity {
  readonly id: string;
  readonly email?: never;
}

/**
 * Selector accepted by `user(...)`: either `{ email }` or `{ id }`.
 */
export type UserPoolIdentity = UserPoolEmailIdentity | UserPoolIdIdentity;

/**
 * Internal normalized form of a validated `UserPoolIdentity`.
 */
export type NormalizedUserPoolIdentity =
  | { readonly by: 'email'; readonly value: string }
  | { readonly by: 'id'; readonly value: string };

/**
 * One user entry returned by a listing (`users()` or `group(name).users()`),
 * carrying everything except group memberships.
 */
export interface PoolUserSummary<TPool extends WaldeUserPoolClass = WaldeUserPoolClass> {
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name: Option<string>;
  /** The language that Walde and the agent of the site use with the user, two small letters. */
  readonly language: Option<string>;
  readonly status: PoolUserStatus;
  readonly enabled: boolean;
  readonly attributes: WaldeUserPoolAttributeValues<TPool>;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The external identity providers linked to the user, sorted; empty for a user who never signed in with one. */
  readonly linkedProviders: readonly WaldeIdentityProviderKind[];
}

/**
 * Full user record returned by `get()` and `create()`, including group
 * memberships.
 */
export interface PoolUser<TPool extends WaldeUserPoolClass = WaldeUserPoolClass>
  extends PoolUserSummary<TPool> {
  readonly groups: readonly WaldeUserPoolGroupName<TPool>[];
}

/**
 * One page returned by `users()` or `group(name).users()`.
 */
export interface UserPoolPage<TPool extends WaldeUserPoolClass = WaldeUserPoolClass> {
  readonly items: readonly PoolUserSummary<TPool>[];
  readonly nextCursor: string;
}

type AttributeScalarFor<TDescriptor> =
  TDescriptor extends WaldeUserAttributeDefinition<infer TType, boolean>
    ? TType extends 'string'
      ? string
      : TType extends 'number'
        ? number
        : TType extends 'boolean'
          ? boolean
          : never
    : never;

/**
 * Names of custom attributes declared as required on `TPool`, or `never` when
 * the pool declares none (including when it inherits the base class's wide
 * `attributes` type).
 */
export type RequiredUserPoolAttributeKeys<TPool extends WaldeUserPoolClass> =
  string extends keyof TPool['attributes']
    ? never
    : {
        [K in Extract<keyof TPool['attributes'], string>]:
          TPool['attributes'][K] extends WaldeUserAttributeDefinition<
            WaldeUserAttributeType,
            infer TRequired
          >
            ? [TRequired] extends [true]
              ? K
              : never
            : never;
      }[Extract<keyof TPool['attributes'], string>];

/**
 * Writable map of custom attribute values accepted by `profile(...)`.
 */
export type UserPoolProfileAttributes<TPool extends WaldeUserPoolClass> =
  string extends keyof TPool['attributes']
    ? Readonly<Record<string, never>>
    : {
        readonly [K in Extract<keyof TPool['attributes'], string>]?: AttributeScalarFor<
          TPool['attributes'][K]
        >;
      };

/**
 * Profile values accepted by `profile(...)` on invite (`create()`) and update
 * (`update()`). Never carries `email`.
 */
export interface UserPoolProfile<TPool extends WaldeUserPoolClass = WaldeUserPoolClass> {
  readonly name?: string;
  /** Two small letters, such as `it`. */
  readonly language?: string;
  readonly attributes?: UserPoolProfileAttributes<TPool>;
  readonly email?: never;
}

/**
 * Validated, normalized profile carrying an optional `name` and `language`, and encoded
 * attribute strings keyed by Walde attribute name (never prefixed with
 * `custom:`).
 */
export interface EncodedUserPoolProfile {
  readonly name: string | undefined;
  readonly language: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Validates an email address under the spec rule: a non-empty string
 * containing exactly one `@` with non-empty characters on both sides.
 */
export function isValidUserPoolEmail(value: string): boolean {
  if (value.length === 0 || /\s/.test(value)) {
    return false;
  }
  const parts = value.split('@');
  return parts.length === 2 && parts[0].length > 0 && parts[1].length > 0;
}

/**
 * Eagerly validates the selector passed to `user(...)`. Throws
 * `WaldeValidationError` naming the pool and selector on any invalid shape or
 * value.
 */
export function parseUserPoolIdentity(
  raw: unknown,
  poolName: string,
): NormalizedUserPoolIdentity {
  if (!isPlainObject(raw)) {
    throw new WaldeValidationError(
      `Invalid user selector for user pool "${poolName}": expected an object with either "email" or "id".`,
      { pool: poolName, selector: raw },
    );
  }

  const definedKeys = Object.keys(raw).filter((key): boolean => raw[key] !== undefined);
  if (definedKeys.length !== 1) {
    throw new WaldeValidationError(
      `Invalid user selector for user pool "${poolName}": provide exactly one of "email" or "id" (received keys: ${definedKeys.length === 0 ? 'none' : definedKeys.join(', ')}).`,
      { pool: poolName, keys: definedKeys },
    );
  }

  const key = definedKeys[0];
  if (key !== 'email' && key !== 'id') {
    throw new WaldeValidationError(
      `Invalid user selector "${key}" for user pool "${poolName}": expected "email" or "id".`,
      { pool: poolName, selector: key },
    );
  }

  const value = raw[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new WaldeValidationError(
      `Invalid user selector "${key}" for user pool "${poolName}": value must be a non-empty string.`,
      { pool: poolName, selector: key },
    );
  }

  if (key === 'email') {
    if (!isValidUserPoolEmail(value)) {
      throw new WaldeValidationError(
        `Invalid user selector "email" for user pool "${poolName}": "${value}" must contain one "@" with characters on both sides.`,
        { pool: poolName, selector: 'email' },
      );
    }
    return { by: 'email', value };
  }

  return { by: 'id', value };
}

/**
 * Validates and encodes a `profile(...)` payload against `definition`. Throws
 * `WaldeValidationError` naming the pool and offending attribute on any error.
 */
export function encodeUserPoolProfile(
  definition: UserPoolDefinition,
  raw: unknown,
): EncodedUserPoolProfile {
  if (!isPlainObject(raw)) {
    throw new WaldeValidationError(
      `Invalid profile for user pool "${definition.name}": expected an object with optional "name", "language" and "attributes".`,
      { pool: definition.name },
    );
  }

  for (const key of Object.keys(raw)) {
    if (key === 'email' && raw[key] !== undefined) {
      throw new WaldeValidationError(
        `Invalid profile for user pool "${definition.name}": "email" cannot be passed in profile() because the email is the username and cannot change.`,
        { pool: definition.name, attribute: 'email' },
      );
    }
    if (key !== 'name' && key !== 'language' && key !== 'attributes' && key !== 'email') {
      throw new WaldeValidationError(
        `Invalid profile for user pool "${definition.name}": unknown field "${key}"; expected "name", "language" or "attributes".`,
        { pool: definition.name, field: key },
      );
    }
  }

  let name: string | undefined;
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string') {
      throw new WaldeValidationError(
        `Invalid profile for user pool "${definition.name}": "name" must be a string.`,
        { pool: definition.name, attribute: 'name' },
      );
    }
    name = raw.name;
  }

  if (raw.language !== undefined && !isUserLanguage(raw.language)) {
    throw new WaldeValidationError(
      `Invalid profile for user pool "${definition.name}": "language" is two small letters, such as "it".`,
      { pool: definition.name, attribute: 'language' },
    );
  }

  const encodedAttributes: Record<string, string> = {};
  if (raw.attributes !== undefined) {
    if (!isPlainObject(raw.attributes)) {
      throw new WaldeValidationError(
        `Invalid profile for user pool "${definition.name}": "attributes" must be an object.`,
        { pool: definition.name },
      );
    }
    const specsByName = new Map<string, UserPoolAttributeSpec>(
      definition.attributes.map((spec): [string, UserPoolAttributeSpec] => [spec.name, spec]),
    );
    for (const [attrName, attrValue] of Object.entries(raw.attributes)) {
      if (attrValue === undefined) {
        continue;
      }
      const spec = specsByName.get(attrName);
      if (spec === undefined) {
        throw new WaldeValidationError(
          `Unknown custom attribute "${attrName}" on user pool "${definition.name}".`,
          { pool: definition.name, attribute: attrName },
        );
      }
      encodedAttributes[attrName] = encodeAttributeScalar(definition.name, spec, attrValue);
    }
  }

  return Object.freeze({
    name,
    language: raw.language,
    attributes: Object.freeze(encodedAttributes),
  });
}

function encodeAttributeScalar(
  poolName: string,
  spec: UserPoolAttributeSpec,
  value: unknown,
): string {
  if (spec.type === 'string') {
    if (typeof value !== 'string') {
      throw new WaldeValidationError(
        `Invalid value for custom attribute "${spec.name}" on user pool "${poolName}": expected a string.`,
        { pool: poolName, attribute: spec.name, expectedType: 'string' },
      );
    }
    return value;
  }
  if (spec.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new WaldeValidationError(
        `Invalid value for custom attribute "${spec.name}" on user pool "${poolName}": expected a finite number.`,
        { pool: poolName, attribute: spec.name, expectedType: 'number' },
      );
    }
    return String(value);
  }
  if (spec.type === 'boolean') {
    if (typeof value !== 'boolean') {
      throw new WaldeValidationError(
        `Invalid value for custom attribute "${spec.name}" on user pool "${poolName}": expected a boolean.`,
        { pool: poolName, attribute: spec.name, expectedType: 'boolean' },
      );
    }
    return value ? 'true' : 'false';
  }
  throw new WaldeValidationError(
    `Unsupported attribute type "${String(spec.type)}" for custom attribute "${spec.name}" on user pool "${poolName}".`,
    { pool: poolName, attribute: spec.name },
  );
}

/**
 * Asserts that every custom attribute declared as required on `definition` is
 * present in `attributes`. Throws `WaldeValidationError` naming the missing
 * attribute.
 */
export function assertRequiredAttributesForCreate(
  definition: UserPoolDefinition,
  attributes: Readonly<Record<string, string>>,
): void {
  for (const spec of definition.attributes) {
    if (spec.required && !Object.prototype.hasOwnProperty.call(attributes, spec.name)) {
      throw new WaldeValidationError(
        `Missing required custom attribute "${spec.name}" when inviting a user to user pool "${definition.name}".`,
        { pool: definition.name, attribute: spec.name },
      );
    }
  }
}

/**
 * Decodes raw attribute string values (keyed by Walde attribute name, without
 * `custom:` prefix) into the typed frozen object matching `this.user().attributes`
 * (required attributes as direct values, optional attributes as `Option<T>`).
 */
export function decodeUserPoolAttributes<TPool extends WaldeUserPoolClass>(
  definition: UserPoolDefinition,
  rawAttributes: Readonly<Record<string, string>>,
  userId: string,
): WaldeUserPoolAttributeValues<TPool> {
  const result: Record<string, unknown> = {};
  for (const spec of definition.attributes) {
    const raw = rawAttributes[spec.name];
    if (raw === undefined) {
      if (spec.required) {
        throw new WaldeUnexpectedError(
          `The user ${userId} of the user pool '${definition.name}' has no valid value for the attribute '${spec.name}'.`,
          new Error(`Missing required attribute ${spec.name}`),
        );
      }
      result[spec.name] = none();
    } else {
      const parsed = parseEncodedAttribute(spec, raw, definition.name, userId);
      result[spec.name] = spec.required ? parsed : some(parsed);
    }
  }
  return Object.freeze(result) as WaldeUserPoolAttributeValues<TPool>;
}

function parseEncodedAttribute(
  spec: UserPoolAttributeSpec,
  raw: string,
  poolName: string,
  userId: string,
): string | number | boolean {
  if (spec.type === 'string') {
    return raw;
  }
  if (spec.type === 'number') {
    const parsed = raw.trim().length > 0 ? Number(raw) : Number.NaN;
    if (Number.isFinite(parsed)) {
      return parsed;
    }
    throw new WaldeUnexpectedError(
      `The user ${userId} of the user pool '${poolName}' has no valid value for the attribute '${spec.name}'.`,
      new Error('Invalid number attribute'),
    );
  }
  if (spec.type === 'boolean') {
    if (raw === 'true') {
      return true;
    }
    if (raw === 'false') {
      return false;
    }
    throw new WaldeUnexpectedError(
      `The user ${userId} of the user pool '${poolName}' has no valid value for the attribute '${spec.name}'.`,
      new Error('Invalid boolean attribute'),
    );
  }
  throw new WaldeUnexpectedError(
    `Unsupported attribute type '${String(spec.type)}' for attribute '${spec.name}'.`,
    new Error('Unsupported attribute type'),
  );
}
