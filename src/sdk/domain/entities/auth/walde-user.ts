import { type Option, none, some } from '@/std';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import type {
  WaldeUserPoolAttributeValues,
  WaldeUserPoolClass,
} from '../user-pool';
import type {
  DefaultUserPoolName,
  UserPoolAttributes,
  UserPoolGroups,
} from '../user-pool-auth-types';
import type { UserPoolDefinition } from '../user-pool-definition';
import { deriveUserPoolNameFromClass } from '../user-pool-definition-reader';
import type { UserPoolAttributeConfig, UserPoolConfig } from './user-pool-config';

export type WaldeUserPoolParam = string | WaldeUserPoolClass;

type WaldeUserGroupFor<TPool> =
  [TPool] extends [never]
    ? never
    : [TPool] extends [string]
      ? UserPoolGroups<TPool>
      : TPool extends { readonly groups: infer TGroups }
        ? string extends keyof TGroups
          ? never
          : Extract<keyof TGroups, string>
        : never;

type WaldeUserAttributesFor<TPool> =
  [TPool] extends [never]
    ? Readonly<Record<never, never>>
    : [TPool] extends [string]
      ? UserPoolAttributes<TPool>
      : [TPool] extends [WaldeUserPoolClass]
        ? WaldeUserPoolAttributeValues<TPool>
        : Readonly<Record<never, never>>;

type WaldeUserPoolNameFor<TPool> =
  [TPool] extends [never]
    ? string
    : [TPool] extends [string]
      ? TPool
      : string;

/**
 * Authenticated Walde user built from verified ID-token claims and the pool's
 * metadata. Works uniformly with a pool name string (`WaldeUser<'users'>` in
 * browser/Vue code) and a pool class (`WaldeUser<typeof UsersUserPool>` inside
 * Cloud API handlers).
 */
export type WaldeUser<TPool extends WaldeUserPoolParam = DefaultUserPoolName> = {
  readonly id: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly username: string;
  readonly name: Option<string>;
  readonly groups: readonly WaldeUserGroupFor<TPool>[];
  inGroup(name: WaldeUserGroupFor<TPool>): boolean;
  readonly pool: WaldeUserPoolNameFor<TPool>;
  isFrom<TClass extends WaldeUserPoolClass>(
    this: unknown,
    poolClass: TClass,
  ): this is WaldeUser<TClass>;
  readonly attributes: WaldeUserAttributesFor<TPool>;
};

/** A Walde user, a person who signs in to the hub, named by email address. */
export type WaldeUserByEmail = { readonly kind: 'email'; readonly email: string };

/** The user that a field of an agent step's input names. */
export type WaldeUserFromInput = { readonly kind: 'input'; readonly field: string };

/** The root user of the site's tenant. */
export type WaldeRootUser = { readonly kind: 'root' };

/** Every user of the site's tenant. */
export type WaldeAllUsers = { readonly kind: 'all' };

/** A person that the agent of a step may write to. */
export type WaldeRecipient = WaldeUserByEmail | WaldeUserFromInput;

/**
 * The ways to name a Walde user of the site's own tenant. They answer plain
 * data: whether such a user exists is found out when the person is needed.
 * Only `fromInput` can also mean a user of one of the site's pools.
 * The type of the same name is somebody else: a signed-in user of one of the
 * site's pools.
 */
export const WaldeUser = Object.freeze({
  /** The user with this address. Capital letters make no difference. */
  email(email: string): WaldeUserByEmail {
    return Object.freeze({ kind: 'email' as const, email });
  },
  /**
   * The user in a field of the step's input: an email address, or
   * `{ scope: 'walde', userId }`, the form in which a case names its sender.
   * An agent that writes on WhatsApp or Telegram takes a user of one of the
   * site's user pools too, as `{ scope: 'pool', pool, userId }`.
   */
  fromInput(field: string): WaldeUserFromInput {
    return Object.freeze({ kind: 'input' as const, field });
  },
  /** The root user, who created the account. */
  root(): WaldeRootUser {
    return Object.freeze({ kind: 'root' as const });
  },
  /** Every user there is at the moment the people are needed. */
  all(): WaldeAllUsers {
    return Object.freeze({ kind: 'all' as const });
  },
});

export interface WaldeUserPoolClaimDescriptor {
  readonly name: string;
  readonly attributes: readonly UserPoolAttributeConfig[];
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64UrlToUtf8(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLength);

  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(padded[i]);
    const c1 = BASE64_ALPHABET.indexOf(padded[i + 1]);
    const c2 = padded[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 2]);
    const c3 = padded[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 3]);
    if (c0 === -1 || c1 === -1 || (padded[i + 2] !== '=' && c2 === -1) || (padded[i + 3] !== '=' && c3 === -1)) {
      throw new WaldeUnexpectedError('Invalid base64url segment in ID token', new Error('Invalid base64url'));
    }
    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 !== -1) {
      bytes.push(((c1 & 0x0f) << 4) | (c2 >> 2));
    }
    if (c3 !== -1) {
      bytes.push(((c2 & 0x03) << 6) | c3);
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function parseCustomAttributeValue(
  attribute: UserPoolAttributeConfig,
  raw: unknown,
  poolName: string,
  userId: string,
): string | number | boolean {
  if (attribute.type === 'string') {
    if (typeof raw === 'string') {
      return raw;
    }
    throw new WaldeUnexpectedError(
      `The user ${userId} of the user pool '${poolName}' has no valid value for the attribute '${attribute.name}'.`,
      new Error('Invalid string attribute'),
    );
  }
  if (attribute.type === 'number') {
    const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim().length > 0 ? Number(raw) : Number.NaN;
    if (Number.isFinite(parsed)) {
      return parsed;
    }
    throw new WaldeUnexpectedError(
      `The user ${userId} of the user pool '${poolName}' has no valid value for the attribute '${attribute.name}'.`,
      new Error('Invalid number attribute'),
    );
  }
  if (attribute.type === 'boolean') {
    if (typeof raw === 'boolean') {
      return raw;
    }
    if (raw === 'true') {
      return true;
    }
    if (raw === 'false') {
      return false;
    }
    throw new WaldeUnexpectedError(
      `The user ${userId} of the user pool '${poolName}' has no valid value for the attribute '${attribute.name}'.`,
      new Error('Invalid boolean attribute'),
    );
  }
  throw new WaldeUnexpectedError(
    `Unsupported attribute type '${String(attribute.type)}' for attribute '${attribute.name}'.`,
    new Error('Unsupported attribute type'),
  );
}

/**
 * Pure domain mapper turning decoded Cognito ID-token claims (and a pool's
 * attribute declarations) into a frozen `WaldeUser`. Shared between the browser
 * session (Part 3) and the verified Cloud API caller (Part 4).
 */
export class IdTokenUserMapper {
  decodeClaims(idToken: string): Readonly<Record<string, unknown>> {
    const segments = idToken.split('.');
    if (segments.length !== 3 || segments[1].length === 0) {
      throw new WaldeUnexpectedError('Malformed JWT ID token', new Error('Malformed JWT'));
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(decodeBase64UrlToUtf8(segments[1]));
    } catch (error) {
      if (error instanceof WaldeUnexpectedError) {
        throw error;
      }
      throw new WaldeUnexpectedError(
        'Failed to decode JWT ID token payload',
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new WaldeUnexpectedError('JWT ID token payload is not an object', new Error('Invalid JWT payload'));
    }
    return parsed as Readonly<Record<string, unknown>>;
  }

  fromClaims<TPool extends WaldeUserPoolParam = DefaultUserPoolName>(params: {
    readonly claims: Readonly<Record<string, unknown>>;
    readonly pool: WaldeUserPoolClaimDescriptor;
  }): WaldeUser<TPool> {
    const { claims, pool } = params;
    const sub = claims['sub'];
    if (typeof sub !== 'string' || sub.length === 0) {
      throw new WaldeUnexpectedError(
        `ID token for user pool '${pool.name}' is missing required 'sub' claim.`,
        new Error('Missing sub claim'),
      );
    }

    const email = claims['email'];
    if (typeof email !== 'string' || email.length === 0) {
      throw new WaldeUnexpectedError(
        `The user ${sub} of the user pool '${pool.name}' has no valid value for the attribute 'email'.`,
        new Error('Missing email claim'),
      );
    }

    const username = claims['cognito:username'];
    if (typeof username !== 'string' || username.length === 0) {
      throw new WaldeUnexpectedError(
        `The user ${sub} of the user pool '${pool.name}' has no valid value for the attribute 'cognito:username'.`,
        new Error('Missing cognito:username claim'),
      );
    }

    const rawVerified = claims['email_verified'];
    const emailVerified = rawVerified === true || rawVerified === 'true';

    const rawName = claims['name'];
    const name: Option<string> =
      typeof rawName === 'string' && rawName.length > 0 ? some(rawName) : none();

    const rawGroups = claims['cognito:groups'];
    const groupList: string[] = [];
    if (Array.isArray(rawGroups)) {
      for (const entry of rawGroups) {
        if (typeof entry === 'string') {
          groupList.push(entry);
        }
      }
    }
    const groups = Object.freeze(groupList) as readonly WaldeUserGroupFor<TPool>[];

    const attributeValues: Record<string, unknown> = {};
    for (const attribute of pool.attributes) {
      const rawValue = claims[attribute.claim];
      if (rawValue === undefined || rawValue === null) {
        if (attribute.required) {
          throw new WaldeUnexpectedError(
            `The user ${sub} of the user pool '${pool.name}' has no valid value for the attribute '${attribute.name}'.`,
            new Error(`Missing required attribute ${attribute.name}`),
          );
        }
        attributeValues[attribute.name] = none();
      } else {
        const parsedValue = parseCustomAttributeValue(attribute, rawValue, pool.name, sub);
        attributeValues[attribute.name] = attribute.required ? parsedValue : some(parsedValue);
      }
    }

    const frozenAttributes = Object.freeze(attributeValues) as WaldeUserAttributesFor<TPool>;
    const poolName = pool.name;
    const user: WaldeUser<TPool> = Object.freeze({
      id: sub,
      email,
      emailVerified,
      username,
      name,
      groups,
      inGroup(groupName: WaldeUserGroupFor<TPool>): boolean {
        return groups.includes(groupName);
      },
      pool: poolName as WaldeUserPoolNameFor<TPool>,
      isFrom<TClass extends WaldeUserPoolClass>(
        this: unknown,
        poolClass: TClass,
      ): this is WaldeUser<TClass> {
        const targetName = deriveUserPoolNameFromClass(poolClass);
        return targetName !== null && targetName === poolName;
      },
      attributes: frozenAttributes,
    }) as WaldeUser<TPool>;
    return user;
  }

  fromClaimsForDefinition<TPool extends WaldeUserPoolClass = WaldeUserPoolClass>(params: {
    readonly claims: Readonly<Record<string, unknown>>;
    readonly definition: UserPoolDefinition;
  }): WaldeUser<TPool> {
    const descriptor: WaldeUserPoolClaimDescriptor = {
      name: params.definition.name,
      attributes: params.definition.attributes.map((attr) => ({
        name: attr.name,
        claim: attr.cognitoName,
        type: attr.type,
        required: attr.required,
      })),
    };
    return this.fromClaims<TPool>({ claims: params.claims, pool: descriptor });
  }

  fromIdToken<TPool extends WaldeUserPoolParam = DefaultUserPoolName>(params: {
    readonly idToken: string;
    readonly pool: UserPoolConfig;
  }): WaldeUser<TPool> {
    const claims = this.decodeClaims(params.idToken);
    return this.fromClaims<TPool>({ claims, pool: params.pool });
  }
}
