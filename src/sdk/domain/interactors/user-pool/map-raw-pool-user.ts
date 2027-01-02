import { type Option, none, some } from '@/std';
import { linkedProvidersFromIdentities } from '@/sdk/domain/entities/identity-provider';
import {
  decodeUserPoolAttributes,
  type PoolUser,
  type PoolUserSummary,
} from '@/sdk/domain/entities/pool-user';
import {
  userPoolUsername,
  type WaldeUserPoolClass,
  type WaldeUserPoolGroupName,
} from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type {
  RawPoolUser,
  RawPoolUserSummary,
  UserPoolAdminIdentity,
} from '@/sdk/domain/ports/out/user-pool-admin-engine';

export function normalizeEngineIdentity(identity: UserPoolAdminIdentity): UserPoolAdminIdentity {
  if (identity.by === 'email') {
    return { by: 'email', value: userPoolUsername(identity.value) };
  }
  return { by: 'id', value: identity.value };
}

export function mapRawPoolUserSummary<TPool extends WaldeUserPoolClass>(
  definition: UserPoolDefinition,
  raw: RawPoolUserSummary,
): PoolUserSummary<TPool> {
  const attributes = decodeUserPoolAttributes<TPool>(definition, raw.attributes, raw.id);
  const name: Option<string> = raw.name !== undefined && raw.name.length > 0 ? some(raw.name) : none();
  return Object.freeze({
    id: raw.id,
    username: raw.username,
    email: raw.email,
    emailVerified: raw.emailVerified,
    name,
    language: raw.language === undefined ? none() : some(raw.language),
    status: raw.status,
    enabled: raw.enabled,
    attributes,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    linkedProviders: linkedProvidersFromIdentities(raw.identities),
  });
}

export function mapRawPoolUser<TPool extends WaldeUserPoolClass>(
  definition: UserPoolDefinition,
  raw: RawPoolUser,
): PoolUser<TPool> {
  const summary = mapRawPoolUserSummary<TPool>(definition, raw);
  const groups = Object.freeze([...raw.groups]) as readonly WaldeUserPoolGroupName<TPool>[];
  return Object.freeze({
    ...summary,
    groups,
  });
}
